//! Install and uninstall logic. No UI code in here.

use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    os::windows::process::CommandExt,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::OnceLock,
    thread::sleep,
    time::Duration,
};

use winreg::{enums::*, RegKey};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\ColdFox";
const NO_WINDOW: u32 = 0x0800_0000;
const DETACHED: u32 = 0x0000_0008;
const MAGIC: &[u8; 8] = b"CFXSETUP";
/// The list of files setup put into the install folder, one relative path per line.
const MANIFEST: &str = "coldfox-files.lst";
/// Its first line. A file without it is somebody else's and is never read as a list.
const MANIFEST_HEADER: &str = "Cold Fox setup file list v1";
/// What still has to run once the uninstaller is closed, see `clean_up`.
static CLEANUP: OnceLock<String> = OnceLock::new();

#[derive(Clone)]
pub struct Options {
    pub dir: PathBuf,
    pub desktop_shortcut: bool,
    pub launch: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { dir: default_dir(), desktop_shortcut: true, launch: true }
    }
}

pub fn default_dir() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| r"C:\Users\Public".into())).join("Programs").join("Cold Fox")
}

// ---------- payload: a zip appended to this exe, found through a 16 byte footer ----------

struct Slice {
    file: File,
    start: u64,
    len: u64,
    pos: u64,
}

impl Read for Slice {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let left = self.len.saturating_sub(self.pos) as usize;
        let n = buf.len().min(left);
        if n == 0 {
            return Ok(0);
        }
        self.file.seek(SeekFrom::Start(self.start + self.pos))?;
        let got = self.file.read(&mut buf[..n])?;
        self.pos += got as u64;
        Ok(got)
    }
}

impl Seek for Slice {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let p = match to {
            SeekFrom::Start(n) => n as i64,
            SeekFrom::End(n) => self.len as i64 + n,
            SeekFrom::Current(n) => self.pos as i64 + n,
        };
        if p < 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "seek before start"));
        }
        self.pos = p as u64;
        Ok(self.pos)
    }
}

/// (offset of the zip inside this exe, zip length), or None for the stub-only uninstaller.
fn payload_range() -> Option<(u64, u64)> {
    let mut f = File::open(std::env::current_exe().ok()?).ok()?;
    let total = f.metadata().ok()?.len();
    if total < 16 {
        return None;
    }
    f.seek(SeekFrom::Start(total - 16)).ok()?;
    let mut foot = [0u8; 16];
    f.read_exact(&mut foot).ok()?;
    if &foot[8..] != MAGIC {
        return None;
    }
    let off = u64::from_le_bytes(foot[..8].try_into().ok()?);
    Some((off, total - 16 - off))
}

fn open_zip() -> Result<zip::ZipArchive<Slice>, String> {
    let (off, len) = payload_range().ok_or("This installer has no files inside. Download it again.")?;
    let file = File::open(std::env::current_exe().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    zip::ZipArchive::new(Slice { file, start: off, len, pos: 0 }).map_err(|e| format!("The installer is damaged: {e}"))
}

pub fn has_payload() -> bool {
    payload_range().is_some()
}

/// Installed size in MB, read from the zip index (cheap).
pub fn installed_size_mb() -> f32 {
    let Ok(mut z) = open_zip() else { return 0.0 };
    let mut n = 0u64;
    for i in 0..z.len() {
        if let Ok(f) = z.by_index_raw(i) {
            n += f.size();
        }
    }
    n as f32 / (1024.0 * 1024.0)
}

// ---------- helpers ----------

fn start_menu_lnk() -> PathBuf {
    PathBuf::from(std::env::var("APPDATA").unwrap_or_default())
        .join(r"Microsoft\Windows\Start Menu\Programs")
        .join("Cold Fox.lnk")
}

fn desktop_lnk() -> PathBuf {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders")
        .and_then(|k| k.get_value::<String, _>("Desktop"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default()).join("Desktop"))
        .join("Cold Fox.lnk")
}

/// The PowerShell test for "this process runs from `dir`". Not -like, where [x] is a wildcard.
fn running_from(dir: &Path) -> String {
    let mut folder = format!("{}\\", dir.display().to_string().trim_end_matches('\\'));
    // PowerShell ends a '...' string at curly quotes too; all of them are escaped by doubling.
    for quote in ['\'', '\u{2018}', '\u{2019}', '\u{201a}', '\u{201b}'] {
        folder = folder.replace(quote, &format!("{quote}{quote}"));
    }
    format!("$_.Path -and $_.Path.StartsWith('{folder}', [StringComparison]::OrdinalIgnoreCase)")
}

/// A Windows tool by its full path. By name alone, a file of that name lying next to the
/// installer (in Downloads, say) would be run instead.
fn system32(tool: &str) -> PathBuf {
    PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into())).join("System32").join(tool)
}

/// Stops Cold Fox, but only the copy that lives in `dir` (never someone's dev build).
fn kill_coldfox(dir: &Path) {
    let script = format!(
        "Get-Process coldfox -ErrorAction SilentlyContinue | Where-Object {{ {} }} | Stop-Process -Force",
        running_from(dir)
    );
    let _ = Command::new(system32(r"WindowsPowerShell\v1.0\powershell.exe"))
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(NO_WINDOW)
        .output();
    sleep(Duration::from_millis(400));
}

fn make_lnk(target: &Path, dir: &Path, lnk: &Path) -> Result<(), String> {
    if let Some(parent) = lnk.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create the shortcut folder: {e}"))?;
    }
    let mut sl = mslnk::ShellLink::new(target).map_err(|e| format!("Shortcut: {e:?}"))?;
    sl.set_working_dir(Some(dir.to_string_lossy().into_owned()));
    sl.set_name(Some("Cold Fox".into()));
    sl.create_lnk(lnk).map_err(|e| format!("Shortcut: {e:?}"))
}

fn create_with_retry(path: &Path) -> Result<File, String> {
    let mut last = String::new();
    for _ in 0..8 {
        match File::create(path) {
            Ok(f) => return Ok(f),
            Err(e) => {
                last = e.to_string();
                sleep(Duration::from_millis(300));
            }
        }
    }
    Err(format!("Could not write {}: {last}", path.display()))
}

// ---------- what setup put where ----------

/// A line of the manifest, only if it stays inside the install folder.
fn safe_relative(line: &str) -> Option<PathBuf> {
    let path = Path::new(line.trim());
    let inside = path.components().all(|c| matches!(c, Component::Normal(_)));
    (inside && !line.trim().is_empty()).then(|| path.to_path_buf())
}

/// The files listed by an earlier setup, or None if `dir` has no list of ours.
fn read_manifest(dir: &Path) -> Option<Vec<PathBuf>> {
    let text = fs::read_to_string(dir.join(MANIFEST)).ok()?;
    let mut lines = text.lines();
    (lines.next()? == MANIFEST_HEADER).then(|| lines.filter_map(safe_relative).collect())
}

/// Remembers which files are Cold Fox's, including ones left by an earlier version.
fn write_manifest(dir: &Path, written: &[PathBuf]) -> Result<(), String> {
    let mut all: BTreeSet<PathBuf> = read_manifest(dir).unwrap_or_default().into_iter().filter(|p| dir.join(p).is_file()).collect();
    all.extend(written.iter().cloned());
    let mut text = format!("{MANIFEST_HEADER}\n");
    text.extend(all.iter().map(|p| format!("{}\n", p.display())));
    fs::write(dir.join(MANIFEST), text).map_err(|e| format!("Could not write the file list: {e}"))
}

/// Whether `rel`, or a folder on the way to it, is a junction or a link to somewhere else.
fn through_link(dir: &Path, rel: &Path) -> bool {
    rel.ancestors()
        .filter(|p| !p.as_os_str().is_empty())
        .any(|p| fs::symlink_metadata(dir.join(p)).is_ok_and(|m| m.file_type().is_symlink()))
}

/// Removes what setup installed, then the folders that are empty after that. Anything else
/// stays: people can pick a folder that already holds their own things. Nothing behind a
/// junction is touched.
fn remove_installed(dir: &Path) {
    let listed = read_manifest(dir);
    let ours = listed.is_some();
    let mut files = listed.unwrap_or_default();
    if files.is_empty() {
        // No list to go by: take the program only and leave the rest alone.
        files.push(PathBuf::from("coldfox.exe"));
    }
    let mut folders = BTreeSet::new();
    for rel in &files {
        if through_link(dir, rel) {
            continue;
        }
        let _ = fs::remove_file(dir.join(rel));
        folders.extend(rel.ancestors().skip(1).filter(|p| !p.as_os_str().is_empty()).map(Path::to_path_buf));
    }
    // Deepest first. remove_dir refuses a folder that still has something in it.
    for rel in folders.iter().rev() {
        // remove_dir would take away a junction even though its target still has files.
        if !through_link(dir, rel) {
            let _ = fs::remove_dir(dir.join(rel));
        }
    }
    if ours {
        let _ = fs::remove_file(dir.join(MANIFEST));
    }
}

/// The default folder belongs to Cold Fox alone, so it can go as a whole.
fn is_own_folder(dir: &Path, default: &Path) -> bool {
    let norm = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_lowercase();
    norm(dir) == norm(default)
}

// ---------- where to install ----------

/// Whether `dir` has things in it and no sign of Cold Fox.
fn holds_other_things(dir: &Path) -> bool {
    let empty = fs::read_dir(dir).map(|mut d| d.next().is_none()).unwrap_or_else(|_| !dir.is_dir());
    !empty && !dir.join("coldfox.exe").is_file() && read_manifest(dir).is_none()
}

fn resolve_dir(chosen: &Path, default: &Path) -> Result<PathBuf, String> {
    if chosen.to_string_lossy().trim().is_empty() {
        return Err("Choose a folder to install into.".into());
    }
    let full = std::path::absolute(chosen).map_err(|e| format!("{} is not a usable folder: {e}", chosen.display()))?;
    // Going through the components drops a trailing backslash.
    let mut dir: PathBuf = full.components().collect();
    while !is_own_folder(&dir, default) && holds_other_things(&dir) {
        dir.push("Cold Fox");
    }
    Ok(dir)
}

/// Where setup really installs when the person picks `chosen`: a folder that already holds
/// other things gets a "Cold Fox" folder inside, so their files are never overwritten or
/// later removed as Cold Fox's.
pub fn install_dir(chosen: &Path) -> Result<PathBuf, String> {
    resolve_dir(chosen, &default_dir())
}

/// Runs from `clean_up`, a moment after uninstall.exe has closed.
fn cleanup_command(dir: &Path, own_folder: bool) -> String {
    let wait = "ping 127.0.0.1 -n 3 >nul";
    if own_folder {
        format!("{wait} & rmdir /s /q \"{}\"", dir.display())
    } else {
        // Without /s: the folder goes only if nothing of the person's is left in it.
        format!("{wait} & del /f /q \"{}\" & rmdir \"{}\"", dir.join("uninstall.exe").display(), dir.display())
    }
}

// ---------- install ----------

/// Puts the uninstaller, the file list and then the browser into `dir`; returns the unpacked
/// size. The uninstaller goes first: an old one removes the whole folder, so it must not
/// outlive an update that fails halfway.
fn put_files<R: Read + Seek>(
    dir: &Path,
    stub: &mut impl Read,
    zip: &mut zip::ZipArchive<R>,
    progress: &dyn Fn(f32, &str),
) -> Result<u64, String> {
    progress(0.05, "Adding the uninstaller");
    let mut out = create_with_retry(&dir.join("uninstall.exe"))?;
    io::copy(stub, &mut out).map_err(|e| format!("Could not write the uninstaller: {e}"))?;
    drop(out);

    // The list goes in before the files, so that a half-finished install can still be removed.
    let listed: Vec<PathBuf> = (0..zip.len())
        .filter_map(|i| {
            let entry = zip.by_index_raw(i).ok()?;
            let rel = entry.enclosed_name().filter(|_| !entry.is_dir())?;
            safe_relative(&rel.to_string_lossy())
        })
        .collect();
    write_manifest(dir, &listed)?;

    let total: u64 = (0..zip.len()).filter_map(|i| zip.by_index_raw(i).ok().map(|f| f.size())).sum::<u64>().max(1);
    let mut done = 0u64;
    let mut buf = vec![0u8; 256 * 1024];
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| format!("The installer is damaged: {e}"))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut f = create_with_retry(&out)?;
        loop {
            let n = entry.read(&mut buf).map_err(|e| format!("Unpacking failed: {e}"))?;
            if n == 0 {
                break;
            }
            f.write_all(&buf[..n]).map_err(|e| format!("Could not write {}: {e}", out.display()))?;
            done += n as u64;
        }
        if i % 40 == 0 {
            let name = rel.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            progress(0.06 + 0.80 * (done as f32 / total as f32), &format!("Unpacking {name}"));
        }
    }
    Ok(total)
}

pub fn install(opts: &Options, progress: &dyn Fn(f32, &str)) -> Result<(), String> {
    // Never the current folder by accident, never on top of the person's own files.
    let opts = Options { dir: install_dir(&opts.dir)?, ..opts.clone() };

    progress(0.02, "Closing Cold Fox if it is running");
    kill_coldfox(&opts.dir);

    progress(0.04, "Preparing the folder");
    fs::create_dir_all(&opts.dir).map_err(|e| format!("Could not create {}: {e}", opts.dir.display()))?;

    let mut zip = open_zip()?;
    // The uninstaller is just the stub: the first part of this file, without the browser.
    let off = payload_range().map(|r| r.0).unwrap_or(u64::MAX);
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut stub = File::open(&me).map_err(|e| e.to_string())?.take(off);
    let total = put_files(&opts.dir, &mut stub, &mut zip, progress)?;
    let uninstaller = opts.dir.join("uninstall.exe");

    progress(0.92, "Creating shortcuts");
    let exe = opts.dir.join("coldfox.exe");
    make_lnk(&exe, &opts.dir, &start_menu_lnk())?;
    if opts.desktop_shortcut {
        make_lnk(&exe, &opts.dir, &desktop_lnk())?;
    } else {
        let _ = fs::remove_file(desktop_lnk());
    }

    progress(0.97, "Registering with Windows");
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (k, _) = hkcu.create_subkey(UNINSTALL_KEY).map_err(|e| format!("Registry: {e}"))?;
    let s = |name: &str, v: &str| k.set_value(name, &v.to_string()).map_err(|e| format!("Registry: {e}"));
    s("DisplayName", "Cold Fox")?;
    s("DisplayVersion", VERSION)?;
    s("Publisher", "Cold Fox")?;
    s("InstallLocation", &opts.dir.to_string_lossy())?;
    s("DisplayIcon", &exe.to_string_lossy())?;
    s("UninstallString", &format!("\"{}\" --uninstall", uninstaller.display()))?;
    s("QuietUninstallString", &format!("\"{}\" --uninstall --silent", uninstaller.display()))?;
    k.set_value("EstimatedSize", &((total / 1024) as u32)).map_err(|e| format!("Registry: {e}"))?;
    k.set_value("NoModify", &1u32).map_err(|e| format!("Registry: {e}"))?;
    k.set_value("NoRepair", &1u32).map_err(|e| format!("Registry: {e}"))?;

    progress(1.0, "Done");
    if opts.launch {
        launch(&opts.dir);
    }
    Ok(())
}

pub fn launch(dir: &Path) {
    let _ = Command::new(dir.join("coldfox.exe")).current_dir(dir).creation_flags(DETACHED).spawn();
}

// ---------- uninstall ----------

pub fn install_dir_of_self() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(Path::to_path_buf)
}

pub fn uninstall(remove_data: bool, progress: &dyn Fn(f32, &str)) -> Result<(), String> {
    let dir = install_dir_of_self().ok_or("Could not tell where Cold Fox is installed.")?;
    if !dir.join("coldfox.exe").exists() {
        return Err("Cold Fox was not found next to this uninstaller.".into());
    }

    progress(0.10, "Closing Cold Fox");
    kill_coldfox(&dir);

    progress(0.30, "Removing shortcuts");
    let _ = fs::remove_file(start_menu_lnk());
    let _ = fs::remove_file(desktop_lnk());

    progress(0.50, "Cleaning the registry");
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(UNINSTALL_KEY);
    // Entries Cold Fox writes itself when it is made the default browser.
    for k in [
        r"Software\Classes\ColdFoxHTML",
        r"Software\Classes\ColdFoxURL",
        r"Software\Clients\StartMenuInternet\ColdFox",
    ] {
        let _ = hkcu.delete_subkey_all(k);
    }
    if let Ok(reg) = hkcu.open_subkey_with_flags(r"Software\RegisteredApplications", KEY_SET_VALUE) {
        let _ = reg.delete_value("Cold Fox");
    }

    if remove_data {
        progress(0.65, "Removing your bookmarks, history and settings");
        for var in ["APPDATA", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let _ = fs::remove_dir_all(PathBuf::from(base).join("Cold Fox"));
            }
        }
    }

    progress(0.80, "Removing files");
    remove_files(&dir, is_own_folder(&dir, &default_dir()));

    progress(1.0, "Done");
    Ok(())
}

/// Removes what can go while uninstall.exe is running and leaves the rest to `clean_up`.
fn remove_files(dir: &Path, own_folder: bool) {
    if !own_folder {
        remove_installed(dir);
    }
    let _ = CLEANUP.set(cleanup_command(dir, own_folder));
}

/// uninstall.exe cannot delete itself or its folder while it runs, so call this last, after
/// the window has closed. Does nothing if nothing was uninstalled.
pub fn clean_up() {
    let Some(command) = CLEANUP.get() else { return };
    let _ = Command::new(system32("cmd.exe"))
        .arg("/C")
        .raw_arg(command)
        // Started from the install folder, it would keep that folder from being removed. System32,
        // because cmd looks for ping in the current folder first.
        .current_dir(system32(""))
        // Not DETACHED: Windows then ignores NO_WINDOW and ping opens a console window of its own.
        .creation_flags(NO_WINDOW)
        .spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh folder under the system temp folder; nothing here touches a real install.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("coldfox-setup-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn put(dir: &Path, rel: &str) {
        let path = dir.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "x").unwrap();
    }

    #[test]
    fn a_chosen_folder_keeps_everything_setup_did_not_install() {
        let dir = scratch("keeps");
        for rel in ["thesis.docx", "photos/fox.jpg", "defaults/my-notes.txt", "coldfox.exe", "defaults/pref/prefs.js", "browser/a/b.dll"] {
            put(&dir, rel);
        }
        write_manifest(&dir, &["coldfox.exe".into(), r"defaults\pref\prefs.js".into(), r"browser\a\b.dll".into()]).unwrap();

        remove_installed(&dir);

        for rel in ["thesis.docx", "photos/fox.jpg", "defaults/my-notes.txt"] {
            assert!(dir.join(rel).is_file(), "{rel} must stay");
        }
        for rel in ["coldfox.exe", "defaults/pref", "browser", MANIFEST] {
            assert!(!dir.join(rel).exists(), "{rel} must go");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_file_list_cannot_reach_outside_the_folder() {
        let root = scratch("outside");
        let dir = root.join("install");
        put(&root, "keep.txt");
        put(&dir, "coldfox.exe");
        let outside = root.join("keep.txt");
        fs::write(dir.join(MANIFEST), format!("{MANIFEST_HEADER}\n..\\keep.txt\n{}\ncoldfox.exe\n", outside.display())).unwrap();

        remove_installed(&dir);

        assert!(outside.is_file());
        assert!(!dir.join("coldfox.exe").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_update_still_remembers_files_from_the_older_version() {
        let dir = scratch("update");
        put(&dir, "old.dll");
        put(&dir, "coldfox.exe");
        write_manifest(&dir, &["old.dll".into()]).unwrap();
        write_manifest(&dir, &["coldfox.exe".into()]).unwrap();
        assert_eq!(read_manifest(&dir).unwrap(), [PathBuf::from("coldfox.exe"), PathBuf::from("old.dll")]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_cleanup_command_leaves_a_folder_that_still_has_files() {
        let root = scratch("command");
        let dir = root.join("My Apps & things");
        let run = |dir: &Path| {
            let status = Command::new("cmd").arg("/C").raw_arg(cleanup_command(dir, false)).creation_flags(NO_WINDOW).status();
            status.unwrap();
        };

        put(&dir, "uninstall.exe");
        put(&dir, "thesis.docx");
        run(&dir);
        assert!(dir.join("thesis.docx").is_file());
        assert!(!dir.join("uninstall.exe").exists());

        fs::remove_file(dir.join("thesis.docx")).unwrap();
        put(&dir, "uninstall.exe");
        run(&dir);
        assert!(!dir.exists(), "an empty folder goes too");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_the_default_folder_is_removed_with_everything_in_it() {
        let own = Path::new(r"C:\Users\x\AppData\Local\Programs\Cold Fox");
        let chosen = Path::new(r"C:\Users\x\Documents");
        assert!(is_own_folder(Path::new(r"c:\users\x\appdata\local\programs\cold fox"), own));
        assert!(!is_own_folder(chosen, own));
        assert!(cleanup_command(own, true).contains("rmdir /s /q"));
        assert!(!cleanup_command(chosen, false).contains("/s"));
    }

    fn junction(link: &Path, target: &Path) {
        let status = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).creation_flags(NO_WINDOW).output().unwrap();
        assert!(status.status.success(), "mklink failed");
    }

    /// A small stored zip held in memory, standing in for the payload.
    fn payload(files: &[(&str, &str)]) -> Vec<u8> {
        let mut out = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, text) in files {
            out.start_file(*name, stored).unwrap();
            out.write_all(text.as_bytes()).unwrap();
        }
        out.finish().unwrap().into_inner()
    }

    #[test]
    fn a_failed_update_does_not_leave_the_old_uninstaller() {
        let dir = scratch("failed-update");
        for (rel, text) in [("uninstall.exe", "old uninstaller"), ("coldfox.exe", "old browser"), ("thesis.docx", "mine")] {
            fs::write(dir.join(rel), text).unwrap();
        }
        let mut bytes = payload(&[("coldfox.exe", "new browser"), ("browser/late.dll", "LIBRARY")]);
        let at = bytes.windows(7).position(|w| w == b"LIBRARY").unwrap();
        bytes[at] ^= 1; // the checksum of the second file no longer matches
        let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();

        let result = put_files(&dir, &mut "new uninstaller".as_bytes(), &mut zip, &|_, _| {});

        assert!(result.unwrap_err().starts_with("Unpacking failed"));
        assert_eq!(fs::read_to_string(dir.join("uninstall.exe")).unwrap(), "new uninstaller");
        remove_installed(&dir);
        assert!(!dir.join("coldfox.exe").exists() && !dir.join("browser").exists(), "the half install can be removed");
        assert!(dir.join("thesis.docx").is_file());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_folder_with_other_things_gets_a_folder_of_its_own() {
        let root = scratch("resolve");
        let default = root.join("default");
        let docs = root.join("docs");
        put(&docs, "thesis.docx");
        put(&docs, "install-manifest.txt");
        let sub = docs.join("Cold Fox");
        assert_eq!(resolve_dir(&docs, &default).unwrap(), sub);
        put(&sub, "notes.txt");
        assert_eq!(resolve_dir(&docs, &default).unwrap(), sub.join("Cold Fox"));

        // New or empty folders, earlier installs (finished or not) and the default stay as picked.
        let empty = root.join("empty");
        fs::create_dir_all(&empty).unwrap();
        let installed = root.join("installed");
        put(&installed, "coldfox.exe");
        put(&installed, "thesis.docx");
        let half = root.join("half");
        fs::create_dir_all(&half).unwrap();
        write_manifest(&half, &["coldfox.exe".into()]).unwrap();
        put(&default, "left-over.dll");
        for dir in [&empty, &installed, &half, &default, &root.join("new")] {
            assert_eq!(&resolve_dir(dir, &default).unwrap(), dir);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_persons_own_list_is_not_believed() {
        let dir = scratch("own-list");
        put(&dir, "thesis.docx");
        put(&dir, "coldfox.exe");
        for name in ["install-manifest.txt", MANIFEST] {
            fs::write(dir.join(name), "thesis.docx\n").unwrap();
        }
        remove_installed(&dir);
        assert!(dir.join("thesis.docx").is_file());
        assert!(dir.join("install-manifest.txt").is_file());
        assert!(!dir.join("coldfox.exe").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_empty_folder_name_is_refused_and_a_relative_one_made_absolute() {
        let default = Path::new(r"C:\nowhere\Cold Fox");
        assert!(resolve_dir(Path::new(""), default).is_err());
        assert!(resolve_dir(Path::new("  "), default).is_err());
        let relative = resolve_dir(Path::new(r"no-such-folder\"), default).unwrap();
        assert!(relative.is_absolute());
        assert!(relative.to_string_lossy().ends_with("no-such-folder"));
    }

    #[test]
    fn nothing_is_deleted_through_a_junction() {
        let root = scratch("junction");
        let dir = root.join("install");
        let outside = root.join("outside");
        put(&outside, "a.dll");
        put(&outside, "deep/b.dll");
        fs::create_dir_all(outside.join("empty")).unwrap();
        put(&dir, "coldfox.exe");
        junction(&dir.join("fonts"), &outside);
        write_manifest(&dir, &["coldfox.exe".into(), r"fonts\a.dll".into(), r"fonts\deep\b.dll".into(), r"fonts\empty\c".into()]).unwrap();

        remove_installed(&dir);

        for rel in ["a.dll", "deep/b.dll", "empty"] {
            assert!(outside.join(rel).exists(), "{rel} must stay");
        }
        assert!(dir.join("fonts").exists(), "the junction itself stays");
        assert!(!dir.join("coldfox.exe").exists());

        // The default folder goes as a whole, which must not follow the junction either.
        Command::new("cmd").arg("/C").raw_arg(cleanup_command(&dir, true)).creation_flags(NO_WINDOW).status().unwrap();
        assert!(!dir.exists());
        assert!(outside.join("a.dll").is_file() && outside.join("deep/b.dll").is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_processes_from_the_install_folder_match() {
        // Runs the filter against made-up processes; nothing is stopped.
        let matches = |dir: &str, path: &str| {
            let script = format!(
                "if ([pscustomobject]@{{ Path = $env:CF_PATH }} | Where-Object {{ {} }}) {{ 'yes' }}",
                running_from(Path::new(dir))
            );
            let out = Command::new("powershell")
                .args(["-NoProfile", "-Command", &script])
                .env("CF_PATH", path)
                .creation_flags(NO_WINDOW)
                .output()
                .unwrap();
            assert!(out.status.success() && out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim() == "yes"
        };
        assert!(matches(r"D:\Apps\", r"D:\Apps\coldfox.exe"));
        assert!(matches(r"D:\", r"D:\coldfox.exe"));
        assert!(matches(r"D:\Apps [x]\Cold Fox", r"d:\apps [x]\cold fox\coldfox.exe"));
        assert!(matches("D:\\Kuba\u{2019}s it's", "D:\\Kuba\u{2019}s it's\\coldfox.exe"));
        assert!(!matches(r"D:\Apps [x]", r"D:\Apps x\coldfox.exe"));
        assert!(!matches(r"D:\Apps", r"D:\Apps2\coldfox.exe"));
    }

    #[test]
    fn the_folder_is_removed_only_after_clean_up_is_called() {
        let root = scratch("later");
        let dir = root.join("install");
        put(&dir, "uninstall.exe");
        put(&dir, "coldfox.exe");

        remove_files(&dir, true);
        sleep(Duration::from_secs(4)); // the uninstall window is still open
        assert!(dir.join("uninstall.exe").is_file() && dir.join("coldfox.exe").is_file());

        clean_up();
        for _ in 0..100 {
            if !dir.exists() {
                break;
            }
            sleep(Duration::from_millis(100));
        }
        assert!(!dir.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
