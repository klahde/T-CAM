# Sync-TrailCam.ps1 - the sync on its own, with nobody at the keyboard.
#
#   .\Sync-TrailCam.ps1                      sync once, now
#   .\Sync-TrailCam.ps1 -Install             do that every hour
#   .\Sync-TrailCam.ps1 -Install -At 18:00   once a day at a set time instead
#   .\Sync-TrailCam.ps1 -Remove              stop doing it
#
# Why hourly: cameras send photos day and night, and at twice a day a morning's
# photos were not here until lunch. Opening the app checks too (see sync-now.mjs).
# The forecast, weather history and backup are redone only every five hours.
#
# Why every day: TrailCam learns whether a camera was working only on days it asks.
# A day nobody asked about cannot be filled in later, and every activity rate
# is divided by the days that are known.
#
# It uses the login Start-TrailCam.ps1 saved in .credentials.xml. That file opens
# only for this Windows account on this PC, so the task runs as you, while you
# are signed in (a locked screen is fine). Nothing here holds a password.
#
# What happened is written to spypoint-data\daily-sync.log.

param([switch]$Install, [switch]$Remove, [string[]]$At)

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
    # Through conhost, because Windows 11 hands a plain powershell.exe to Windows Terminal,
    # which shows a window in spite of -WindowStyle Hidden. Closing it would end the sync.
    $action = New-ScheduledTaskAction -Execute 'conhost.exe' -WorkingDirectory $PSScriptRoot `
        -Argument "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    # StartWhenAvailable: a PC asleep at the hour syncs when it wakes instead of
    # losing the day. The battery settings are off by default on a laptop.
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew `
        -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    $when = if ($At) { @($At | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ }) }
        else { New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1) }
    Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Force `
        -Trigger $when `
        -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
        -Description 'Fetches new trail camera photos, camera status and weather.' | Out-Null
    $next = (Get-ScheduledTaskInfo -TaskName $taskName).NextRunTime
    Write-Host "  Automatic sync is on. Next run: $next" -ForegroundColor Green
    exit 0
}

# --- One sync ----------------------------------------------------------------
New-Item -ItemType Directory -Force -Path 'spypoint-data' | Out-Null
$logPath = 'spypoint-data\daily-sync.log'
function Note($msg) {
    Add-Content -LiteralPath $logPath -Encoding utf8 -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg)
}
if (Test-Path -LiteralPath $logPath) {
    $old = @(Get-Content -LiteralPath $logPath -Encoding utf8)
    if ($old.Count -gt 2000) { $old | Select-Object -Last 1000 | Set-Content -LiteralPath $logPath -Encoding utf8 }
}

# A refused password is not tried again every hour, which is how an account gets
# locked. Saving the login again makes the file newer, and that starts it up.
$refused = 'spypoint-data\login-refused'
if ((Test-Path -LiteralPath $refused) -and (Test-Path -LiteralPath '.credentials.xml') -and
    (Get-Item -LiteralPath $refused).LastWriteTime -gt (Get-Item -LiteralPath '.credentials.xml' -Force).LastWriteTime) { exit 1 }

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

# A Windows notification, under PowerShell's own name because TrailCam is not an
# installed program. Nice to have, so nothing here can fail the sync.
function Show-Toast($title, $body) {
    try {
        [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
        $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
        $text = $xml.GetElementsByTagName('text')
        [void]$text.Item(0).AppendChild($xml.CreateTextNode($title))
        [void]$text.Item(1).AppendChild($xml.CreateTextNode($body))
        $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
    } catch { Note "  (no Windows notification: $($_.Exception.Message))" }
}

# Weather history, property lines, the day's pick and the alerts. New alerts come
# back as lines; three at most are shown, and the rest wait in the app.
function Update-Alerts($arguments) {
    $daily = Invoke-Node "daily.mjs $arguments"
    $new = @($daily.text -split "`n" | Where-Object { $_ -match '^ALERT (.+?) \| (.*)$' })
    foreach ($line in ($new | Select-Object -First 3)) {
        if ($line -match '^ALERT (.+?) \| (.*)$') { Show-Toast "TrailCam: $($Matches[1])" $Matches[2].Trim() }
    }
    if ($new.Count -gt 3) { Show-Toast 'TrailCam' "$($new.Count - 3) more alerts are on the Reports page." }
}

for ($try = 1; $try -le 3; $try++) {
    Note "Sync started (attempt $try)"
    $sync = Invoke-Node 'spypoint-sync.mjs --quiet'
    if ($sync.ok) { break }
    # A refused password is not a bad connection. Trying it again and again is
    # how an account gets locked.
    if ($sync.text -match '(?i)rejected|HTTP 40[13]') {
        Note 'FAILED: SpyPoint refused the login.'
        Set-Content -LiteralPath $refused -Value (Get-Date) -Encoding utf8
        Update-Alerts '--failed "SpyPoint refused the login. Start TrailCam and save it again."'
        exit 1
    }
    if ($try -lt 3) { Start-Sleep -Seconds 600 }
}
if (-not $sync.ok) {
    Note 'FAILED after 3 attempts.'
    Update-Alerts '--failed "SpyPoint could not be reached after three tries. The next sync picks up what was missed."'
    exit 1
}

# Photos and alerts every time. The rest changes slowly, and the weather service is free.
$planFile = 'spypoint-data\plan.json'
if ((Test-Path -LiteralPath $planFile) -and (Get-Item -LiteralPath $planFile).LastWriteTime -gt (Get-Date).AddHours(-5)) {
    Update-Alerts '--quick'
    Note 'Done.'
    exit 0
}

# The plan is a nicety: a weather service having a bad day must not mark the
# whole sync as failed.
$plan = Invoke-Node 'hunt-planner.mjs --days 14 --quiet'
Update-Alerts ''
Note $(if ($plan.ok) { 'Done.' } else { 'Done, without a new hunt plan.' })
exit 0
