$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'DailyScanHybrid'
$engine = Join-Path $root 'engine'
$state = Join-Path $root 'state'
$python = Join-Path $root 'venv\Scripts\python.exe'
$pin = '0f5b8eecfbad114bb15662a7e92226e82df70613'
function Check([string]$exe,[string[]]$arguments) {
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Setup command failed.' }
}
if ((Get-TimeZone).Id -ne 'India Standard Time') { throw 'India Standard Time required.' }
if (Test-Path (Join-Path $env:LOCALAPPDATA 'DailyScanRunner\state\LIVE-ENABLED')) { throw 'Old runner must be disabled first.' }
if (Test-Path (Join-Path $state 'HYBRID-ENABLED')) { throw 'Stop active hybrid runner before setup.' }
New-Item -ItemType Directory -Force $root | Out-Null
. (Join-Path $PSScriptRoot 'Private-State.ps1')
Set-PrivateState $state
if (-not (Test-Path (Join-Path $engine '.git'))) { Check 'git' @('clone','--no-checkout','https://github.com/CM0077/daily-scan.git',$engine) }
if ((& git -C $engine config --get remote.origin.url) -ne 'https://github.com/CM0077/daily-scan.git') { throw 'Wrong engine repository.' }
Check 'git' @('-C',$engine,'fetch','origin')
Check 'git' @('-C',$engine,'checkout','--detach',$pin)
if ((& git -C $engine status --porcelain --untracked-files=all) -or $LASTEXITCODE -ne 0) { throw 'Engine is not clean.' }
if (-not (Test-Path $python)) { Check 'py' @('-3.12','-m','venv',(Join-Path $root 'venv')) }
Check $python @('-m','pip','install','-r',(Join-Path $engine 'requirements.txt'),'tzdata','cryptography>=44,<47')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'hybrid_runner.py'),(Join-Path $PSScriptRoot 'Run-Hybrid.ps1'),(Join-Path $PSScriptRoot 'nightly_sync.py'),(Join-Path $PSScriptRoot 'Private-State.ps1') -Destination $root -Force
$origin = Read-Host 'Private coordinator HTTPS URL (provided at activation)'
if ($origin -notmatch '^https://[a-z0-9.-]+\.(workers|pages)\.dev$') { throw 'Invalid URL.' }
$key = Read-Host 'Independent PC coordinator key' -AsSecureString
if ($key.Length -lt 43) { throw 'Invalid key length.' }
$key | Export-Clixml (Join-Path $root 'coordinator.xml')
$origin | Set-Content -Encoding ascii (Join-Path $root 'origin.txt')
# Archive key is separately backed up by the owner; never sent to GitHub.
if (-not (Test-Path (Join-Path $root 'archive.xml'))) {
    $archive = Read-Host 'Archive encryption key (Fernet, 44 characters)' -AsSecureString
    if ($archive.Length -ne 44) { throw 'Invalid archive key.' }
    $archive | Export-Clixml (Join-Path $root 'archive.xml')
}
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 6)
$settings.Enabled = $false
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$runner = Join-Path $root 'Run-Hybrid.ps1'
$schedules = @{intraday=@('08:49','09:20');close=@('15:34','15:44','15:54');delivery=@('16:10','16:20','16:35','16:45');sync=@('22:00')}
foreach ($mode in $schedules.Keys) {
    $action = New-ScheduledTaskAction -Execute $ps -Argument ('-NoProfile -File "'+$runner+'" -Mode '+$mode) -WorkingDirectory $root
    $triggers = @($schedules[$mode] | ForEach-Object { New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At (Get-Date -Date $_) })
    if ($mode -eq 'intraday') {
        # Two weekly triggers, not 64 separate triggers (Task Scheduler limit).
        $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date -Date '09:20') -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Minutes 311)
        $triggers[1].Repetition = $repeat.Repetition
    }
    if ($mode -ne 'sync') { $triggers += New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name) }
    $name = 'Daily Scan Hybrid - '+$mode
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null
    Disable-ScheduledTask -TaskName $name | Out-Null
}
Write-Output 'Installed disabled. Activation requires coordinated cloud cutover.'
