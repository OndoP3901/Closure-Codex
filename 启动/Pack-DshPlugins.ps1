param([string]$Destination = $PSScriptRoot)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $repo 'tauri/tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $config.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$') {
    throw 'Expected a release version in tauri/tauri.conf.json.'
}
$out = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)).FullName
$npm = if ($env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }

foreach ($package in @('themes/dsh', 'shared/plugins/dsh-closure-companion-bridge')) {
    Push-Location -LiteralPath (Join-Path $repo $package)
    try {
        $manifest = Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json
        # npm chooses its tarball name before prepack, so update the manifest first.
        if ($manifest.version -cne $version) {
            & $npm version $version --no-git-tag-version --ignore-scripts
            if ($LASTEXITCODE -ne 0) { throw "Could not set $package to $version." }
        }
        & $npm pack --pack-destination $out
        if ($LASTEXITCODE -ne 0) { throw "Could not pack $package." }
    } finally {
        Pop-Location
    }
}
