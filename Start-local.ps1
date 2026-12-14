# Local development only. Installs packages under the extracted project.
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
function Confirm-LocalCommand {
    if ($LASTEXITCODE -ne 0) { throw "Local setup stopped. See the command output above." }
}
$version = [version]((node.exe --version).TrimStart('v'))
if ($version -lt [version]'22.19.0') {
    $runtime = Join-Path $PSScriptRoot '.wrangler/runtime'
    $nodeBin = Join-Path $runtime 'node_modules/node/bin'
    if (-not (Test-Path -LiteralPath (Join-Path $nodeBin 'node.exe'))) {
        New-Item -ItemType Directory -Force -Path $runtime | Out-Null
        npm.cmd install --prefix $runtime --no-audit --no-fund node@22.22.0
        Confirm-LocalCommand
    }
    $env:Path = "$nodeBin;$env:Path"
}
if (-not (Test-Path -LiteralPath './node_modules/wrangler/bin/wrangler.js')) {
    npm.cmd ci --no-audit --no-fund
    Confirm-LocalCommand
}
node.exe scripts/setup.mjs
Confirm-LocalCommand
node.exe node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --local
Confirm-LocalCommand
node.exe node_modules/wrangler/bin/wrangler.js dev --local --ip 127.0.0.1
Confirm-LocalCommand
