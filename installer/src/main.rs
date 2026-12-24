#![windows_subsystem = "windows"]

mod i18n;
mod install;
mod ui;

use std::{fs, io::Write, path::PathBuf};

use install::Options;

/// Silent mode has no window or console, so the result goes to a file in %TEMP%.
fn log_line(text: &str) {
    let path = std::env::temp_dir().join("coldfox-setup.log");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{text}");
    }
}

/// The folder after `--dir`. A flag with no folder gives "", which setup refuses: PowerShell
/// drops an empty argument, and that must not turn into the default folder or the next flag.
fn dir_argument(args: &[String]) -> Option<String> {
    let at = args.iter().position(|a| a.eq_ignore_ascii_case("--dir"))?;
    Some(args.get(at + 1).filter(|v| !v.starts_with("--")).cloned().unwrap_or_default())
}

#[link(name = "kernel32")]
extern "system" {
    fn SetDefaultDllDirectories(flags: u32) -> i32;
}
const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x800;

fn main() {
    // Setup is run from Downloads, where anybody's opengl32.dll or uxtheme.dll may lie.
    // SAFETY: a flag-only Win32 call, made before anything else loads a library.
    unsafe { SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32) };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |flag: &str| args.iter().any(|a| a.eq_ignore_ascii_case(flag));

    let exe_stem = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    let uninstall = has("--uninstall") || exe_stem == "uninstall";
    let silent = has("--silent") || has("/S");

    if uninstall {
        if silent {
            let code = match install::uninstall(has("--remove-data"), &|_, _| {}) {
                Ok(()) => 0,
                Err(e) => {
                    log_line(&format!("ERROR uninstalling: {e}"));
                    1
                }
            };
            install::clean_up();
            std::process::exit(code);
        }
        ui::run(ui::Mode::Uninstall, Options::default());
        // The window is closed, so uninstall.exe and its folder can go now.
        install::clean_up();
        return;
    }

    let mut opts = Options::default();
    if let Some(dir) = dir_argument(&args) {
        opts.dir = PathBuf::from(dir);
    }
    if silent {
        opts.desktop_shortcut = has("--desktop");
        opts.launch = has("--launch");
        // Resolved first, so the log names the folder that was really used.
        let installed = install::install_dir(&opts.dir).and_then(|dir| {
            opts.dir = dir;
            install::install(&opts, &|_, _| {})
        });
        let code = match installed {
            Ok(()) => {
                log_line(&format!("OK: installed to {}", opts.dir.display()));
                0
            }
            Err(e) => {
                log_line(&format!("ERROR installing: {e}"));
                1
            }
        };
        std::process::exit(code);
    }

    ui::run(ui::Mode::Install, opts);
}

#[cfg(test)]
mod tests {
    #[test]
    fn dir_without_a_folder_is_empty_not_the_default() {
        let dir = |line: &[&str]| super::dir_argument(&line.iter().map(|a| a.to_string()).collect::<Vec<_>>());
        assert_eq!(dir(&["--silent"]), None);
        assert_eq!(dir(&["--dir", r"D:\Apps"]).as_deref(), Some(r"D:\Apps"));
        assert_eq!(dir(&["--DIR", "x"]).as_deref(), Some("x"));
        for line in [&["--dir", ""][..], &["--silent", "--dir"], &["--dir", "--desktop"]] {
            assert_eq!(dir(line).as_deref(), Some(""), "{line:?}");
        }
    }
}
