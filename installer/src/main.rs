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

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |flag: &str| args.iter().any(|a| a.eq_ignore_ascii_case(flag));
    let value_of = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();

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
            std::process::exit(code);
        }
        ui::run(ui::Mode::Uninstall, Options::default());
        return;
    }

    let mut opts = Options::default();
    if let Some(dir) = value_of("--dir") {
        opts.dir = PathBuf::from(dir);
    }
    if silent {
        opts.desktop_shortcut = has("--desktop");
        opts.launch = has("--launch");
        let code = match install::install(&opts, &|_, _| {}) {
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
