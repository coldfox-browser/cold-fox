# Builds installer\Cold-Fox-Setup.exe from the current build (dist\bin).
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
cargo build --release
python pack.py C:\dev\cold-fox\firefox\obj-coldfox-app\dist\bin target\release\coldfox-setup.exe Cold-Fox-Setup.exe
