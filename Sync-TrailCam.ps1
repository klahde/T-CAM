# Sync-TrailCam.ps1 - the sync on its own, with nobody at the keyboard.
#
#   .\Sync-TrailCam.ps1                      sync once, now
#   .\Sync-TrailCam.ps1 -Install             do that every day at 12:30 and 5:30 PM
#   .\Sync-TrailCam.ps1 -Install -At 18:00   at another time
#   .\Sync-TrailCam.ps1 -Remove              stop doing it
#
# Why twice: the cameras check in around 5 PM, so the later run has that day's
# news. The earlier one is for a PC that is off in the evening.
#
# Why daily: TrailCam learns whether a camera was working only on days it asks.
# A day nobody asked about cannot be filled in later, and every activity rate
# is divided by the days that are known.
#
# It uses the login Start-TrailCam.ps1 saved in .credentials.xml. That file opens
# only for this Windows account on this PC, so the task runs as you, while you
# are signed in (a locked screen is fine). Nothing here holds a password.
#
# What happened is written to spypoint-data\daily-sync.log.

param([switch]$Install, [switch]$Remove, [string[]]$At = @('12:30', '17:30'))

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$taskName = 'TrailCam daily sync'

if ($Remove) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "  Removed. TrailCam will sync only when you start it."
    exit 0
}

if ($Install) {
    if (-not (Test-Path -LiteralPath '.credentials.xml')) {
        Write-Host '  No saved login. Run start-trailcam.cmd once and answer y to saving it.' -ForegroundColor Red
        exit 1
    }
    $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $PSScriptRoot `
        -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    # StartWhenAvailable: a PC asleep at the hour syncs when it wakes instead of
    # losing the day. The battery settings are off by default on a laptop.
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew `
        -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Force `
        -Trigger @($At | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }) `
        -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
        -Description 'Fetches new trail camera photos, camera status and weather.' | Out-Null
    $next = (Get-ScheduledTaskInfo -TaskName $taskName).NextRunTime
    Write-Host "  Daily sync is on. Next run: $next" -ForegroundColor Green
    exit 0
}

# --- One sync ----------------------------------------------------------------
New-Item -ItemType Directory -Force -Path 'spypoint-data' | Out-Null
$logPath = 'spypoint-data\daily-sync.log'
function Note($msg) {
    Add-Content -LiteralPath $logPath -Encoding utf8 -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg)
}
# About a season of days; older lines go.
if (Test-Path -LiteralPath $logPath) {
    $old = @(Get-Content -LiteralPath $logPath -Encoding utf8)
    if ($old.Count -gt 2000) { $old | Select-Object -Last 1000 | Set-Content -LiteralPath $logPath -Encoding utf8 }
}

try {
    $cred = Import-Clixml -LiteralPath (Join-Path $PSScriptRoot '.credentials.xml')
    $env:SPYPOINT_EMAIL = $cred.UserName
    $env:SPYPOINT_PASSWORD = $cred.GetNetworkCredential().Password
} catch {
    Note 'FAILED: no saved login this account can read. Run start-trailcam.cmd and save it again.'
    exit 1
}

# Through cmd, because Windows PowerShell turns a program's warnings into errors
# and would stop on the first one.
function Invoke-Node($arguments) {
    $out = & cmd.exe /d /c "node --disable-warning=ExperimentalWarning $arguments 2>&1"
    $code = $LASTEXITCODE
    foreach ($line in $out) { if ("$line".Trim()) { Note "  $line" } }
    return @{ ok = ($code -eq 0); text = ($out -join "`n") }
}

for ($try = 1; $try -le 3; $try++) {
    Note "Sync started (attempt $try)"
    $sync = Invoke-Node 'spypoint-sync.mjs --quiet'
    if ($sync.ok) { break }
    # A refused password is not a bad connection. Trying it again and again is
    # how an account gets locked.
    if ($sync.text -match '(?i)rejected|HTTP 40[13]') { Note 'FAILED: SpyPoint refused the login.'; exit 1 }
    if ($try -lt 3) { Start-Sleep -Seconds 600 }
}
if (-not $sync.ok) { Note 'FAILED after 3 attempts.'; exit 1 }

# The plan is a nicety: a weather service having a bad day must not mark the
# whole sync as failed.
$plan = Invoke-Node 'hunt-planner.mjs --days 14 --quiet'
Note $(if ($plan.ok) { 'Done.' } else { 'Done, without a new hunt plan.' })
exit 0
