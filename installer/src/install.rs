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
static CLEANUP: OnceLock<(PathBuf, bool)> = OnceLock::new();

#[derive(Clone)]
pub struct Options {
    pub dir: PathBuf,
    pub desktop_shortcut: bool,
    pub launch: bool,
}

impl Default for Options {
    fn default() -> Self {
        // An update goes where Cold Fox already is, not into a second copy in the default folder.
        let installed = registered_install().filter(|exe| exe.is_file()).and_then(|exe| exe.parent().map(Path::to_path_buf));
        Self { dir: installed.unwrap_or_else(default_dir), desktop_shortcut: true, launch: true }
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
    // None for a footer that points past the file, not a crash.
    Some((off, (total - 16).checked_sub(off)?))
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

/// Renames a file, giving whatever still holds it (a closing browser, a virus scanner) a moment.
fn move_file(from: &Path, to: &Path) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..8 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = e.to_string();
                sleep(Duration::from_millis(300));
            }
        }
    }
    Err(format!("Could not write {}: {last}", to.display()))
}

/// Writes `path` next to itself first, so a full disk leaves the old file whole, not cut off.
fn replace_file(path: &Path, content: &mut impl Read) -> Result<(), String> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".setup-tmp");
    let tmp = PathBuf::from(tmp);
    let written = File::create(&tmp)
        .and_then(|mut f| io::copy(content, &mut f))
        .map_err(|e| format!("Could not write {}: {e}", path.display()))
        .and_then(|_| move_file(&tmp, path));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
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
    replace_file(&dir.join(MANIFEST), &mut text.as_bytes())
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
    remove_work_folders(dir);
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

fn same_folder(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_lowercase();
    norm(a) == norm(b)
}

/// The default folder belongs to Cold Fox alone, so it can go as a whole.
fn is_own_folder(dir: &Path, default: &Path) -> bool {
    same_folder(dir, default)
}

/// Whether something in the registry that starts `registered` is this install's to remove:
/// it is not when it starts another copy of Cold Fox that is still there.
fn concerns_this_install(registered: Option<&Path>, dir: &Path) -> bool {
    registered.is_none_or(|exe| !exe.is_file() || exe.parent().is_some_and(|folder| same_folder(folder, dir)))
}

/// The program in a command line like `"C:\x\coldfox.exe" -osint -url "%1"`.
fn program_of(command: &str) -> Option<PathBuf> {
    command.strip_prefix('"')?.split_once('"').map(|(program, _)| PathBuf::from(program))
}

/// The browser Windows has on record as installed.
fn registered_install() -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(UNINSTALL_KEY).ok()?;
    let dir: String = key.get_value("InstallLocation").ok()?;
    Some(PathBuf::from(dir).join("coldfox.exe"))
}

/// What "make Cold Fox my default browser" registered, see coldfox/content/defaultbrowser.js.
fn registered_default() -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Classes\ColdFoxURL\shell\open\command").ok()?;
    program_of(&key.get_value::<String, _>("").ok()?)
}

/// The profile and cache folders under `bases`. A base that is not a full path is skipped:
/// an empty APPDATA must not mean "the folder Cold Fox in whatever folder this is".
fn data_folders(bases: impl IntoIterator<Item = Option<std::ffi::OsString>>) -> Vec<PathBuf> {
    bases.into_iter().flatten().map(PathBuf::from).filter(|p| p.is_absolute()).map(|p| p.join("Cold Fox")).collect()
}

/// Whether there is anything here to uninstall, a half-finished install included.
fn is_installed(dir: &Path) -> bool {
    dir.join("coldfox.exe").is_file() || read_manifest(dir).is_some()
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

// An update is unpacked into a work folder first and only then moved over the old files, which
// wait in the same work folder until everything is in place.

/// A file in every work folder, so that only folders setup made itself are ever cleared away.
const WORK_MARK: &str = "coldfox-setup-work";

fn new_work_folder(dir: &Path) -> Result<PathBuf, String> {
    let work = dir.join(format!("coldfox-setup-{}.tmp", std::process::id()));
    fs::create_dir(&work)
        .and_then(|()| fs::write(work.join(WORK_MARK), ""))
        .map_err(|e| format!("Could not write to {}: {e}", dir.display()))?;
    Ok(work)
}

/// What a setup that was cut short left behind.
fn remove_work_folders(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        // file_type does not follow links: a junction is not a folder here.
        let folder = entry.file_type().is_ok_and(|t| t.is_dir());
        if folder && name.starts_with("coldfox-setup-") && name.ends_with(".tmp") && entry.path().join(WORK_MARK).is_file() {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn unpack<R: Read + Seek>(to: &Path, zip: &mut zip::ZipArchive<R>, total: u64, progress: &dyn Fn(f32, &str)) -> Result<(), String> {
    let mut done = 0u64;
    let mut buf = vec![0u8; 256 * 1024];
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| format!("The installer is damaged: {e}"))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = to.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut f = File::create(&out).map_err(|e| format!("Could not write {}: {e}", out.display()))?;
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
    Ok(())
}

/// Moves the unpacked files into `dir`, keeping what they replace in `old`. If one of them
/// cannot be moved, `dir` is put back as it was; the flag says whether that fully worked.
fn move_into_place(dir: &Path, new: &Path, old: &Path, files: &[PathBuf]) -> Result<(), (String, bool)> {
    let mut moved = Vec::new();
    let failed = files.iter().try_for_each(|rel| {
        let (target, saved) = (dir.join(rel), old.join(rel));
        for path in [&target, &saved] {
            fs::create_dir_all(path.parent().unwrap_or(dir)).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
        }
        if target.is_file() {
            move_file(&target, &saved)?;
        }
        moved.push(rel);
        move_file(&new.join(rel), &target)
    });
    let Err(why) = failed else { return Ok(()) };

    let mut restored = true;
    for rel in moved.into_iter().rev() {
        let (target, saved) = (dir.join(rel), old.join(rel));
        // Still in the work folder: this one never got there.
        if !new.join(rel).exists() {
            let _ = fs::remove_file(&target);
        }
        if saved.is_file() {
            restored &= move_file(&saved, &target).is_ok();
        }
        for folder in rel.ancestors().skip(1).filter(|p| !p.as_os_str().is_empty()) {
            // Only empty ones go, and those the old install had are not empty.
            let _ = fs::remove_dir(dir.join(folder));
        }
    }
    Err((why, restored))
}

/// Puts the uninstaller, the file list and then the browser into `dir`; returns the unpacked
/// size. A failed update leaves the old browser as it was, a failed first install leaves
/// nothing. The new uninstaller stays after a failed update: an old one removes the whole
/// folder, so it must not outlive an update.
fn put_files<R: Read + Seek>(
    dir: &Path,
    stub: &mut impl Read,
    zip: &mut zip::ZipArchive<R>,
    progress: &dyn Fn(f32, &str),
) -> Result<u64, String> {
    let fresh = !dir.join("coldfox.exe").is_file() && read_manifest(dir).is_none();
    remove_work_folders(dir);

    let result = (|| {
        progress(0.05, "Adding the uninstaller");
        replace_file(&dir.join("uninstall.exe"), stub)?;

        // The list goes in before the files, so that an install cut short can still be removed.
        let listed: Vec<PathBuf> = (0..zip.len())
            .filter_map(|i| {
                let entry = zip.by_index_raw(i).ok()?;
                let rel = entry.enclosed_name().filter(|_| !entry.is_dir())?;
                safe_relative(&rel.to_string_lossy())
            })
            .collect();
        write_manifest(dir, &listed)?;

        let total: u64 = (0..zip.len()).filter_map(|i| zip.by_index_raw(i).ok().map(|f| f.size())).sum::<u64>().max(1);
        let work = new_work_folder(dir)?;
        let (new, old) = (work.join("new"), work.join("old"));
        let placed = unpack(&new, zip, total, progress)
            .map_err(|why| (why, true))
            .and_then(|()| move_into_place(dir, &new, &old, &listed));
        match placed {
            Ok(()) => {
                let _ = fs::remove_dir_all(&work);
                Ok(total)
            }
            Err((why, true)) => {
                let _ = fs::remove_dir_all(&work);
                Err(why)
            }
            // The old files that could not go back are the only copies: keep them.
            Err((why, false)) => Err(format!("{why}. Run setup again.")),
        }
    })();

    if result.is_err() && fresh {
        let _ = fs::remove_file(dir.join("uninstall.exe"));
        let _ = fs::remove_file(dir.join(MANIFEST));
    }
    result
}

pub fn install(opts: &Options, progress: &dyn Fn(f32, &str)) -> Result<(), String> {
    // Never the current folder by accident, never on top of the person's own files.
    let opts = Options { dir: install_dir(&opts.dir)?, ..opts.clone() };

    progress(0.02, "Closing Cold Fox if it is running");
    kill_coldfox(&opts.dir);

    progress(0.04, "Preparing the folder");
    let new_folder = !opts.dir.exists();
    fs::create_dir_all(&opts.dir).map_err(|e| format!("Could not create {}: {e}", opts.dir.display()))?;

    let mut zip = open_zip()?;
    // The uninstaller is just the stub: the first part of this file, without the browser.
    let off = payload_range().map(|r| r.0).unwrap_or(u64::MAX);
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut stub = File::open(&me).map_err(|e| e.to_string())?.take(off);
    let total = put_files(&opts.dir, &mut stub, &mut zip, progress).inspect_err(|_| {
        if new_folder {
            let _ = fs::remove_dir(&opts.dir); // only if nothing is left in it
        }
    })?;
    let uninstaller = opts.dir.join("uninstall.exe");

    let exe = opts.dir.join("coldfox.exe");
    progress(0.92, "Registering with Windows");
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

    progress(0.97, "Creating shortcuts");
    make_lnk(&exe, &opts.dir, &start_menu_lnk())?;
    if opts.desktop_shortcut {
        // Windows may guard the desktop against programs it does not know. Cold Fox is
        // installed and in the Start menu by now, so that alone is no failure.
        let _ = make_lnk(&exe, &opts.dir, &desktop_lnk());
    }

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
    if !is_installed(&dir) {
        return Err("Cold Fox was not found next to this uninstaller.".into());
    }

    progress(0.10, "Closing Cold Fox");
    kill_coldfox(&dir);

    // With a second copy installed elsewhere, what points at that one stays.
    let listed_here = concerns_this_install(registered_install().as_deref(), &dir);
    progress(0.30, "Removing shortcuts");
    if listed_here {
        let _ = fs::remove_file(start_menu_lnk());
        let _ = fs::remove_file(desktop_lnk());
    }

    progress(0.50, "Cleaning the registry");
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if listed_here {
        let _ = hkcu.delete_subkey_all(UNINSTALL_KEY);
    }
    // Entries Cold Fox writes itself when it is made the default browser.
    if concerns_this_install(registered_default().as_deref(), &dir) {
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
    }

    if remove_data {
        progress(0.65, "Removing your bookmarks, history and settings");
        for folder in data_folders(["APPDATA", "LOCALAPPDATA"].map(std::env::var_os)) {
            let _ = fs::remove_dir_all(folder);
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
    let _ = CLEANUP.set((dir.to_path_buf(), own_folder));
}

/// The command `clean_up` leaves running. The folder reaches cmd through a variable, so a
/// "%name%" in a folder's name stays as written and never points somewhere else.
fn cleanup_process(dir: &Path, own_folder: bool) -> Command {
    let script = if own_folder {
        r#"ping 127.0.0.1 -n 3 >nul & rmdir /s /q "%CF_DIR%""#
    } else {
        // Without /s: the folder goes only if nothing of the person's is left in it.
        r#"ping 127.0.0.1 -n 3 >nul & del /f /q "%CF_DIR%\uninstall.exe" & rmdir "%CF_DIR%""#
    };
    let mut command = Command::new(system32("cmd.exe"));
    command
        // /D: no AutoRun commands from the registry first.
        .args(["/D", "/C"])
        .raw_arg(script)
        .env("CF_DIR", dir)
        // Started from the install folder, it would keep that folder from being removed. System32,
        // because cmd looks for ping in the current folder first.
        .current_dir(system32(""))
        // Not DETACHED: Windows then ignores NO_WINDOW and ping opens a console window of its own.
        .creation_flags(NO_WINDOW);
    command
}

/// uninstall.exe cannot delete itself or its folder while it runs, so call this last, after
/// the window has closed. Does nothing if nothing was uninstalled.
pub fn clean_up() {
    let Some((dir, own_folder)) = CLEANUP.get() else { return };
    let _ = cleanup_process(dir, *own_folder).spawn();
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
            cleanup_process(dir, false).status().unwrap();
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
        let script = |own_folder| format!("{:?}", cleanup_process(chosen, own_folder));
        assert!(script(true).contains("rmdir /s /q"));
        assert!(!script(false).contains("/s "));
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
        assert_eq!(fs::read_to_string(dir.join("coldfox.exe")).unwrap(), "old browser", "the old browser stays whole");
        assert!(!dir.join("browser").exists());
        assert_eq!(names(&dir), ["coldfox-files.lst", "coldfox.exe", "thesis.docx", "uninstall.exe"]);
        fs::remove_dir_all(dir).unwrap();
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut all: Vec<String> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        all.sort();
        all
    }

    fn run_put(dir: &Path, files: &[(&str, &str)]) -> Result<u64, String> {
        let mut zip = zip::ZipArchive::new(io::Cursor::new(payload(files))).unwrap();
        put_files(dir, &mut "new uninstaller".as_bytes(), &mut zip, &|_, _| {})
    }

    #[test]
    fn an_update_that_cannot_replace_a_file_puts_the_old_ones_back() {
        let dir = scratch("rollback");
        put(&dir, "coldfox.exe");
        put(&dir, "browser/omni.ja");
        // A folder where a file has to go: the third move fails, after two have worked.
        put(&dir, "xul.dll/in-the-way");
        let files = [("coldfox.exe", "new"), ("browser/omni.ja", "new"), ("xul.dll", "new"), ("fonts/a.ttf", "new")];

        assert!(run_put(&dir, &files).is_err());

        for rel in ["coldfox.exe", "browser/omni.ja"] {
            assert_eq!(fs::read_to_string(dir.join(rel)).unwrap(), "x", "{rel} is the old one");
        }
        assert_eq!(names(&dir), ["browser", "coldfox-files.lst", "coldfox.exe", "uninstall.exe", "xul.dll"]);

        fs::remove_dir_all(dir.join("xul.dll")).unwrap();
        run_put(&dir, &files).unwrap();
        for (rel, text) in files {
            assert_eq!(fs::read_to_string(dir.join(rel)).unwrap(), text, "{rel}");
        }
        assert_eq!(names(&dir), ["browser", "coldfox-files.lst", "coldfox.exe", "fonts", "uninstall.exe", "xul.dll"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_first_install_leaves_nothing() {
        let dir = scratch("first");
        put(&dir, "b.dll/in-the-way");

        assert!(run_put(&dir, &[("coldfox.exe", "new"), ("a/a.dll", "new"), ("b.dll", "new")]).is_err());

        assert_eq!(names(&dir), ["b.dll"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_work_folders_setup_made_are_cleared_away() {
        let dir = scratch("leftovers");
        put(&dir, "coldfox-setup-1.tmp/coldfox-setup-work");
        put(&dir, "coldfox-setup-1.tmp/old/xul.dll");
        put(&dir, "coldfox-setup-mine.tmp/thesis.docx");
        put(&dir, "coldfox.exe");

        remove_installed(&dir);

        assert_eq!(names(&dir), ["coldfox-setup-mine.tmp"]);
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
        cleanup_process(&dir, true).status().unwrap();
        assert!(!dir.exists());
        assert!(outside.join("a.dll").is_file() && outside.join("deep/b.dll").is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_percent_name_in_the_folder_is_not_expanded() {
        let root = scratch("percent");
        put(&root, "%CF_PROBE%/coldfox.exe");
        put(&root, "victim/thesis.docx");

        cleanup_process(&root.join("%CF_PROBE%"), true).env("CF_PROBE", "victim").status().unwrap();

        assert!(!root.join("%CF_PROBE%").exists());
        assert!(root.join("victim/thesis.docx").is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn another_installed_copy_keeps_its_shortcuts_and_registry_entries() {
        let root = scratch("two");
        let (a, b) = (root.join("a b"), root.join("Łódź"));
        put(&a, "coldfox.exe");
        put(&b, "coldfox.exe");
        assert!(concerns_this_install(Some(&a.join("coldfox.exe")), &a));
        assert!(concerns_this_install(None, &a));
        assert!(concerns_this_install(Some(&root.join("gone/coldfox.exe")), &a));
        assert!(!concerns_this_install(Some(&b.join("coldfox.exe")), &a));
        let command = format!("\"{}\" -osint -url \"%1\"", b.join("coldfox.exe").display());
        assert_eq!(program_of(&command), Some(b.join("coldfox.exe")));
        assert_eq!(program_of("coldfox.exe %1"), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn data_is_only_looked_for_under_full_paths() {
        let bases = [None, Some("".into()), Some("relative".into()), Some(r"C:\Users\x\AppData\Roaming".into())];
        assert_eq!(data_folders(bases), [PathBuf::from(r"C:\Users\x\AppData\Roaming\Cold Fox")]);
    }

    #[test]
    fn a_half_install_can_be_uninstalled() {
        let dir = scratch("half");
        put(&dir, "thesis.docx");
        assert!(!is_installed(&dir));
        write_manifest(&dir, &["coldfox.exe".into()]).unwrap();
        assert!(is_installed(&dir), "no coldfox.exe yet, but the list is there");
        fs::remove_dir_all(dir).unwrap();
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
