# Prints the exact steps to bootstrap the Gecko build on Windows. Installs nothing.
# Bootstrap itself must run inside the MozillaBuild shell, so this script only guides you.
$root = Split-Path -Parent $PSScriptRoot
Write-Host @"
1. Install Visual Studio 2022 (Build Tools or Community) with 'Desktop development with C++'
   and the latest Windows 11 SDK.
2. Install MozillaBuild to C:\mozilla-build (see docs\setup-windows.md).
3. Open the MozillaBuild shell:  C:\mozilla-build\start-shell.bat
4. In that shell run:
     cd /c/dev/cold-fox/firefox
     ./mach bootstrap
5. Then build:
     cp /c/dev/cold-fox/mozconfig/coldfox.mozconfig mozconfig
     ./mach build

Repo root: $root
"@
