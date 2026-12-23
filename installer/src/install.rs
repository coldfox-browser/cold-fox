//! Install and uninstall logic. No UI code in here.

use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    os::windows::process::CommandExt,
    path::{Component, Path, PathBuf},
    process::Command,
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
const MANIFEST: &str = "install-manifest.txt";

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

/// Stops Cold Fox, but only the copy that lives in `dir` (never someone's dev build).
fn kill_coldfox(dir: &Path) {
    let script = format!(
        "Get-Process coldfox -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like '{}\\*' }} | Stop-Process -Force",
        dir.display().to_string().replace('\'', "''")
    );
    let _ = Command::new("powershell")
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

fn read_manifest(dir: &Path) -> Vec<PathBuf> {
    fs::read_to_string(dir.join(MANIFEST)).unwrap_or_default().lines().filter_map(safe_relative).collect()
}

/// Remembers which files are Cold Fox's, including ones left by an earlier version.
fn write_manifest(dir: &Path, written: &[PathBuf]) -> Result<(), String> {
    let mut all: BTreeSet<PathBuf> = read_manifest(dir).into_iter().filter(|p| dir.join(p).is_file()).collect();
    all.extend(written.iter().cloned());
    let text: String = all.iter().map(|p| format!("{}\n", p.display())).collect();
    fs::write(dir.join(MANIFEST), text).map_err(|e| format!("Could not write the file list: {e}"))
}

/// Removes what setup installed, then the folders that are empty after that. Anything else
/// stays: people can pick a folder that already holds their own things.
fn remove_installed(dir: &Path) {
    let mut files = read_manifest(dir);
    if files.is_empty() {
        // No list to go by: take the program only and leave the rest alone.
        files.push(PathBuf::from("coldfox.exe"));
    }
    let mut folders = BTreeSet::new();
    for rel in &files {
        let _ = fs::remove_file(dir.join(rel));
        folders.extend(rel.ancestors().skip(1).filter(|p| !p.as_os_str().is_empty()).map(Path::to_path_buf));
    }
    // Deepest first. remove_dir refuses a folder that still has something in it.
    for rel in folders.iter().rev() {
        let _ = fs::remove_dir(dir.join(rel));
    }
    let _ = fs::remove_file(dir.join(MANIFEST));
}

/// The default folder belongs to Cold Fox alone, so it can go as a whole.
fn is_own_folder(dir: &Path, default: &Path) -> bool {
    let norm = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_lowercase();
    norm(dir) == norm(default)
}

/// uninstall.exe cannot delete itself, so this runs a moment after it has closed.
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

pub fn install(opts: &Options, progress: &dyn Fn(f32, &str)) -> Result<(), String> {
    progress(0.02, "Closing Cold Fox if it is running");
    kill_coldfox(&opts.dir);

    progress(0.04, "Preparing the folder");
    fs::create_dir_all(&opts.dir).map_err(|e| format!("Could not create {}: {e}", opts.dir.display()))?;

    let mut zip = open_zip()?;
    let total: u64 = (0..zip.len()).filter_map(|i| zip.by_index_raw(i).ok().map(|f| f.size())).sum::<u64>().max(1);
    let mut done = 0u64;
    let mut buf = vec![0u8; 256 * 1024];
    let mut written = Vec::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| format!("The installer is damaged: {e}"))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = opts.dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut f = create_with_retry(&out)?;
        written.extend(safe_relative(&rel.to_string_lossy()));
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

    progress(0.88, "Adding the uninstaller");
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let uninstaller = opts.dir.join("uninstall.exe");
    if me != uninstaller {
        // The uninstaller is just the stub: the first part of this file, without the browser.
        let off = payload_range().map(|r| r.0).unwrap_or(u64::MAX);
        let mut src = File::open(&me).map_err(|e| e.to_string())?;
        let mut out = create_with_retry(&uninstaller)?;
        io::copy(&mut (&mut src).take(off), &mut out).map_err(|e| format!("Could not write the uninstaller: {e}"))?;
    }

    write_manifest(&opts.dir, &written)?;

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
    let own_folder = is_own_folder(&dir, &default_dir());
    if !own_folder {
        remove_installed(&dir);
    }
    let _ = Command::new("cmd")
        .arg("/C")
        .raw_arg(cleanup_command(&dir, own_folder))
        .creation_flags(NO_WINDOW | DETACHED)
        .spawn();

    progress(1.0, "Done");
    Ok(())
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
        fs::write(dir.join(MANIFEST), format!("..\\keep.txt\n{}\ncoldfox.exe\n", outside.display())).unwrap();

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
        assert_eq!(read_manifest(&dir), [PathBuf::from("coldfox.exe"), PathBuf::from("old.dll")]);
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
}
