//! Install and uninstall logic. No UI code in here.

use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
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
    // uninstall.exe cannot delete itself, so a helper removes the folder a moment later.
    let _ = Command::new("cmd")
        .arg("/C")
        .raw_arg(format!("ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"{}\"", dir.display()))
        .creation_flags(NO_WINDOW | DETACHED)
        .spawn();

    progress(1.0, "Done");
    Ok(())
}
