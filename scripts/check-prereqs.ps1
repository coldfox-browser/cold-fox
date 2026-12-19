# Read-only check of the Cold Fox build prerequisites. Installs nothing.
$ErrorActionPreference = 'SilentlyContinue'

function Show($name, $ok, $detail) {
    $mark = if ($ok) { '[ok]     ' } else { '[missing]' }
    '{0} {1}  {2}' -f $mark, $name.PadRight(22), $detail
}

$root = Split-Path -Parent $PSScriptRoot

$git = Get-Command git
Show 'git' ([bool]$git) $git.Source
$py = Get-Command python
Show 'python' ([bool]$py) $py.Source
$rust = Get-Command rustc
Show 'rust (rustc)' ([bool]$rust) $rust.Source
Show 'MozillaBuild' (Test-Path 'C:\mozilla-build\start-shell.bat') 'C:\mozilla-build'

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswhere) {
    $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    Show 'VS 2022 C++ tools' ([bool]$vs) $vs
} else {
    Show 'VS 2022 C++ tools' $false 'vswhere not found (Visual Studio Installer missing)'
}

$tree = Join-Path $root 'firefox'
Show 'Gecko source (firefox/)' (Test-Path (Join-Path $tree 'mach')) $tree

$free = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
Show 'free disk on C: >= 100 GB' ($free -ge 100) "$free GB free"
