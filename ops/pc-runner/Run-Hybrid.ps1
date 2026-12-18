param([Parameter(Mandatory)][ValidateSet('intraday','close','delivery','status','AUTO','PC','CLOUD','sync')][string]$Mode)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'DailyScanHybrid'
$state = Join-Path $root 'state'
if ($Mode -in @('intraday','close','delivery','sync')) {
    if (-not (Test-Path (Join-Path $state 'HYBRID-ENABLED'))) { exit 0 }
    . (Join-Path $root 'Private-State.ps1')
    Assert-PrivateState $state
    if (Test-Path (Join-Path $env:LOCALAPPDATA 'DailyScanRunner\state\LIVE-ENABLED')) { throw 'Old runner still enabled.' }
}
$python = Join-Path $root 'venv\Scripts\python.exe'
if ($Mode -eq 'sync') {
    $env:DAILY_SCAN_ARCHIVE_KEY = [Net.NetworkCredential]::new('',(Import-Clixml (Join-Path $root 'archive.xml'))).Password
    try { & $python -B (Join-Path $root 'nightly_sync.py') --state $state; exit $LASTEXITCODE }
    finally { Remove-Item Env:\DAILY_SCAN_ARCHIVE_KEY -ErrorAction SilentlyContinue }
}
$env:DAILY_SCAN_COORDINATOR_ORIGIN = (Get-Content (Join-Path $root 'origin.txt') -Raw).Trim()
$env:DAILY_SCAN_COORDINATOR_KEY = [Net.NetworkCredential]::new('',(Import-Clixml (Join-Path $root 'coordinator.xml'))).Password
try { & $python -B (Join-Path $root 'hybrid_runner.py') $Mode --engine (Join-Path $root 'engine') --state $state; exit $LASTEXITCODE }
finally { Remove-Item Env:\DAILY_SCAN_COORDINATOR_KEY -ErrorAction SilentlyContinue }
