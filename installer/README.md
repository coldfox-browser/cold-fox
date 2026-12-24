# Cold Fox installer

A small Rust (egui) installer: no admin rights, installs to `%LOCALAPPDATA%\Programs\Cold Fox`.

- `build.ps1` builds the stub and appends the zipped browser (`pack.py`) to it.
- A chosen folder that already holds other things gets a `Cold Fox` folder inside it.
- Running setup again updates the installed copy where it is. A failed update leaves the old browser as it was.
- Silent install: `Cold-Fox-Setup.exe --silent --dir <path> [--desktop] [--launch]`
- Silent uninstall: `<install dir>\uninstall.exe --uninstall --silent [--remove-data]`
- First-run configuration (look, search engine, sleeping tabs, import) is the wizard inside Cold Fox.
- Uninstalling removes the whole folder only when it is the default one. Anywhere else it removes the files setup installed (listed in `coldfox-files.lst`) and leaves everything else.
