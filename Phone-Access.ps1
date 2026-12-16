# Phone-Access.ps1 - reach TrailCam from your own phone, anywhere.
#
#   .\Phone-Access.ps1             turn it on, and show the address for the phone
#   .\Phone-Access.ps1 -Remove     turn it off again
#
# It uses Tailscale, a private network made of your own devices. Only devices
# signed in to your Tailscale account can open the address. TrailCam itself still
# answers nobody but this computer; Tailscale passes your phone's requests in.
#
# Only your own Tailscale login can change anything. If you share this computer
# with someone, they can look and not touch.
# Nothing is opened on your router, and this never uses Tailscale's public
# "Funnel" option.
#
# It also sets TrailCam to start, with no window, whenever you sign in to
# Windows. The computer has to be on and awake for the phone to get through.

param([switch]$Remove, [int]$Port = 8787)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$taskName = 'TrailCam app'

$tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
$have = Test-Path -LiteralPath $tailscale

if ($Remove) {
    if ($have) { & $tailscale serve --https=443 off }
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $taskName
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    }
    Write-Host '  Off. TrailCam can be opened only on this computer, when you start it.'
    exit 0
}

if (-not $have) {
    Write-Host '  Tailscale is not installed. Get it from https://tailscale.com/download' -ForegroundColor Red
    exit 1
}
$state = (& $tailscale status --json | Out-String | ConvertFrom-Json)
if ($state.BackendState -ne 'Running') {
    Write-Host '  Tailscale is not signed in. Open it from the Start menu, sign in, then run this again.' -ForegroundColor Red
    exit 1
}

# The server, as a task that starts at sign-in and comes back if it
# stops (Run-App.ps1 does that part).
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
# Through conhost, because Windows 11 hands a plain powershell.exe to Windows Terminal,
# which shows a window in spite of -WindowStyle Hidden. Closing it ended the app.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -WorkingDirectory $PSScriptRoot `
    -Argument "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'Run-App.ps1')`" -Port $Port"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1)
# At sign-in, then looked at every five minutes: IgnoreNew makes that nothing at all
# while it is running.
$triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $me),
    (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)))
Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Force `
    -Trigger $triggers `
    -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
    -Description 'Runs TrailCam so your own phone can reach it through Tailscale.' | Out-Null
Start-ScheduledTask -TaskName $taskName

# Whose changes are taken. Kept beside the photos, never in the code.
$login = $state.User.([string]$state.Self.UserID).LoginName
$data = Join-Path $PSScriptRoot 'spypoint-data'
if ($login -and (Test-Path -LiteralPath $data)) { Set-Content -LiteralPath (Join-Path $data 'owner.txt') -Value $login -Encoding ASCII }

# The first time, Tailscale may print a link here for turning on secure addresses.
& $tailscale serve --bg $Port
if ($LASTEXITCODE -ne 0) {
    Write-Host '  Tailscale did not share it. Follow any link above, then run this again.' -ForegroundColor Red
    exit 1
}
$name = $state.Self.DNSName.TrimEnd('.')
Write-Host ''
Write-Host "  On your phone, with Tailscale on:  https://$name" -ForegroundColor Green
Write-Host '  In Safari, press Share, then Add to Home Screen.'
