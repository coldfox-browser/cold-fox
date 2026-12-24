# Windows build setup

A full build needs roughly 60 to 100 GB including the object directory, and the first build takes
hours. Nothing below is installed automatically. Commands assume the repository is in `C:\dev\cold-fox`.

## 1. Check what is already there

```powershell
.\scripts\check-prereqs.ps1
```

## 2. Visual Studio 2022 with C++

Gecko needs the Windows 11 SDK and the "Desktop development with C++" components. If the
script reports the C++ tools missing, or `mach bootstrap` complains, open the Visual Studio Installer, add or modify Visual Studio 2022 (Community or Build Tools):

- Workload **Desktop development with C++**
- Components: latest Windows 11 SDK, MSVC v143 x64/x86 build tools, C++ ATL, C++ CMake tools
- Language pack: English (Gecko's build expects an English install)

## 3. MozillaBuild

Download the current MozillaBuild installer from Mozilla's build documentation
(Firefox Source Docs, "Windows Prerequisites") and install it to `C:\mozilla-build`.
Do not use a path with spaces.

## 4. Get the source

Clone `mozilla-central` into `firefox\`:

```sh
git clone --depth 1 https://github.com/mozilla-firefox/firefox.git /c/dev/cold-fox/firefox
```

## 5. Start the build shell

```powershell
C:\mozilla-build\start-shell.bat
```

Inside the MozillaBuild shell:

```sh
cd /c/dev/cold-fox/firefox
./mach bootstrap
```

Pick "Firefox for Desktop" when asked. Bootstrap may install more tools (Clang, NASM, Node,
Rust components, sccache). Review its prompts.

## 6. Apply Cold Fox

In PowerShell, from the repository root:

```powershell
.\scripts\apply-patches.ps1 -DryRun   # only checks that the patch still applies
.\scripts\apply-patches.ps1
```

## 7. Build and run

Back in the MozillaBuild shell, in `/c/dev/cold-fox/firefox`:

```sh
cp /c/dev/cold-fox/mozconfig/coldfox-app.mozconfig mozconfig
./mach build
./mach run
```

`mozconfig/coldfox.mozconfig` belongs to an earlier attempt that rebranded Firefox's own front end
and is not used.

## Phishing and malware protection (optional)

Google's phishing and malware lists need a Google Safe Browsing API key, and none is in this
repository. Without one, Cold Fox blocks trackers but does not warn about phishing or malware
sites. To turn it on, keep your key in a file outside the repository and add to the mozconfig:

```
ac_add_options --with-google-safebrowsing-api-keyfile=/c/keys/safebrowsing.key
```

A blocked page currently shows as empty: Cold Fox has no warning page yet.

## Notes

- The clone is shallow (`--depth 1`): enough to build and patch, not for history or bisecting.
  Deepen later with `git fetch --unshallow` if needed.
- Keep the repo path short and without spaces, long paths break Windows builds.
- Exclude `C:\dev\cold-fox` from Windows Defender real-time scanning to speed the build up
  (your decision, a security setting).
