# Cold Fox installer

A small Rust (egui) installer: no admin rights, installs to `%LOCALAPPDATA%\Programs\Cold Fox`.

- `build.ps1` builds the stub and appends the zipped browser (`pack.py`) to it.
- For a release, raise the version in `Cargo.toml` and `VERSION` in `coldfox/components/Updates.sys.mjs` together
  (a test compares them), and tag the GitHub release `v<version>`: installed copies compare that tag with
  their own number to offer the new one.
- A chosen folder that already holds other things gets a `Cold Fox` folder inside it.
- Running setup again updates the installed copy where it is. A failed update leaves the old browser as it was.
- Silent install: `Cold-Fox-Setup.exe --silent --dir <path> [--desktop] [--launch]`
- Silent uninstall: `<install dir>\uninstall.exe --uninstall --silent [--remove-data]`
- First-run configuration (look, search engine, sleeping tabs, import) is the wizard inside Cold Fox.
- Uninstalling removes the whole folder only when it is the default one. Anywhere else it removes the files setup installed (listed in `coldfox-files.lst`) and leaves everything else.
