# Phone-Access.ps1 - reach TrailCam from your own phone, anywhere.
#
#   .\Phone-Access.ps1             turn it on, and show the address for the phone
#   .\Phone-Access.ps1 -Remove     turn it off again
#
# It uses Tailscale, a private network made of your own devices. Only devices
# signed in to your Tailscale account can open the address. TrailCam itself still
# answers nobody but this computer; Tailscale passes your phone's requests in.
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

# The server, as a task that starts at sign-in and comes back if it falls over.
$node = (Get-Command node).Source
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$run = "& '$($node -replace "'", "''")' --disable-warning=ExperimentalWarning serve.mjs --host 127.0.0.1 --port $Port"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $PSScriptRoot `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$run; exit `$LASTEXITCODE`""
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Force `
    -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) `
    -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
    -Description 'Runs TrailCam so your own phone can reach it through Tailscale.' | Out-Null
Start-ScheduledTask -TaskName $taskName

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
