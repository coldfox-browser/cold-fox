# Puts Cold Fox into a Gecko checkout: copies coldfox\ into firefox\coldfox and applies the
# patches in patches\ (changes to a few Gecko build files). Use -DryRun to only check.
param([switch]$DryRun)

$root = Split-Path -Parent $PSScriptRoot
$tree = Join-Path $root 'firefox'

if (-not (Test-Path (Join-Path $tree 'mach'))) {
    Write-Error 'Gecko tree not ready (firefox\mach missing). Clone mozilla-central into firefox\ first.'
    exit 1
}

foreach ($p in Get-ChildItem (Join-Path $root 'patches') -Filter '0*.patch' | Sort-Object Name) {
    if ($DryRun) {
        git -C $tree apply --check $p.FullName
        Write-Host ("check {0}: exit {1}" -f $p.Name, $LASTEXITCODE)
    } else {
        git -C $tree apply $p.FullName
        if ($LASTEXITCODE -ne 0) { Write-Error "Failed: $($p.Name)"; exit 1 }
    }
}

if (-not $DryRun) {
    Copy-Item (Join-Path $root 'coldfox') (Join-Path $tree 'coldfox') -Recurse -Force
    Write-Host 'Copied coldfox\ into the Gecko tree. Build with mozconfig\coldfox-app.mozconfig.'
}
