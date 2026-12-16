# Setup-Home.ps1 - set TrailCam up on a computer that stays at home.
#
# Double-click setup-home.cmd instead of running this directly.
#
#   .\Setup-Home.ps1            do it, asking before each install
#   .\Setup-Home.ps1 -Check     only say what is there and what is missing
#
# It can be run again at any time; what is already done is left alone.
#
#   1. Copies this folder to your user folder, so a USB stick can be removed
#   2. Node.js, which TrailCam runs on
#   3. Your SpyPoint login, encrypted to your account on this computer
#   4. A first sync, then one every hour
#   5. Tailscale, so your own phone can reach it, and only yours
#   6. Staying awake while plugged in

param([switch]$Check)

$ErrorActionPreference = 'Stop'
$home1 = Join-Path $env:USERPROFILE 'TrailCam'

function Say($msg, $colour = 'Gray') { Write-Host "  $msg" -ForegroundColor $colour }
function Step($msg) { Write-Host ''; Write-Host "  $msg" -ForegroundColor White }
function Ask($msg) { (Read-Host "  $msg (y/n)") -match '^\s*(y|yes)\s*$' }
function Stop-Here($msg) { Say $msg 'Red'; exit 1 }
function Update-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Get-NodeVersion {
    $n = Get-Command node -ErrorAction SilentlyContinue
    if (-not $n) { return $null }
    try { return [version]((& node --version | Out-String).Trim().TrimStart('v')) } catch { return $null }
}
function Install-App($id, $name, $link) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Stop-Here "Install $name from $link, then run this again."
    }
    if (-not (Ask "Download and install $name from its maker?")) {
        Stop-Here "TrailCam needs $name for this step. Run this again when you are ready."
    }
    Say 'Windows may ask for permission. Choose Yes.'
    & winget install --id $id -e --source winget
    Update-Path
}

$tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
function Get-TailscaleState {
    if (-not (Test-Path -LiteralPath $tailscale)) { return 'missing' }
    try { return (& $tailscale status --json | Out-String | ConvertFrom-Json).BackendState } catch { return 'stopped' }
}
$needNode = [version]'22.13.0'

Write-Host ''
Say 'TrailCam setup' 'Green'

if ($Check) {
    $v = Get-NodeVersion
    Say "Folder:      $PSScriptRoot"
    Say "Data:        $(if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'spypoint-data\trailcam.db')) { 'here' } else { 'missing' })"
    Say "Node.js:     $(if (-not $v) { 'missing' } elseif ($v -lt $needNode) { "$v, too old" } else { $v })"
    Say "Login:       $(if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.credentials.xml')) { 'saved' } else { 'not saved yet' })"
    Say "Daily sync:  $(if (Get-ScheduledTask -TaskName 'TrailCam daily sync' -ErrorAction SilentlyContinue) { 'on' } else { 'off' })"
    Say "Tailscale:   $(Get-TailscaleState)"
    exit 0
}

# --- 1. A folder that stays ---------------------------------------------------
if ($PSScriptRoot.TrimEnd('\') -ne $home1) {
    Step "1. Copying TrailCam to $home1"
    if (Test-Path -LiteralPath $home1) {
        Say 'There is already a TrailCam folder there, so nothing was copied over it.' 'Yellow'
        Say "To carry on with that one, open it and double-click setup-home: $home1"
        exit 1
    }
    # Under another name until it is whole, so a pulled USB stick leaves no half copy.
    $part = "$home1.copying"
    if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Recurse -Force }
    Copy-Item -LiteralPath $PSScriptRoot -Destination $part -Recurse -Force
    Get-ChildItem -LiteralPath $part -Recurse -File -Force | Unblock-File
    Rename-Item -LiteralPath $part -NewName 'TrailCam'
    Say 'Copied.' 'Green'
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $home1 'Setup-Home.ps1')
    exit $LASTEXITCODE
}
Set-Location -LiteralPath $PSScriptRoot

# --- 2. Node.js ---------------------------------------------------------------
Step '2. Node.js'
$v = Get-NodeVersion
if (-not $v -or $v -lt $needNode) {
    Install-App 'OpenJS.NodeJS.LTS' 'Node.js' 'https://nodejs.org'
    $v = Get-NodeVersion
    if (-not $v -or $v -lt $needNode) { Stop-Here 'Node.js is not ready yet. Restart the computer, then run this again.' }
}
Say "Ready ($v)." 'Green'

# What the app needs to look at photos by itself. A packed copy brings it along.
$seen = & node --disable-warning=ExperimentalWarning get-recognition.mjs --check
if ("$seen" -match 'Missing' -and (Ask 'Fetch the free photo recognition files (about 155 MB)? Without them tags are less exact.')) {
    & node --disable-warning=ExperimentalWarning get-recognition.mjs
    if ($LASTEXITCODE -ne 0) { Say 'That did not finish. Everything else still works; run this again to retry.' 'Yellow' }
}

# --- 3 and 4. Login, first sync, daily sync -----------------------------------
Step '3. Your SpyPoint login'
$credPath = Join-Path $PSScriptRoot '.credentials.xml'
$cred = $null
if (Test-Path -LiteralPath $credPath) {
    # A file from another computer cannot be opened here, and is asked for again.
    try { $cred = Import-Clixml -LiteralPath $credPath } catch { Remove-Item -LiteralPath $credPath -Force }
}
for ($try = 1; $try -le 3; $try++) {
    if (-not $cred) {
        Say 'Type your SpyPoint app login. The password stays hidden as you type.'
        $email = Read-Host '  SpyPoint email'
        $pw = Read-Host '  SpyPoint password' -AsSecureString
        if ([string]::IsNullOrWhiteSpace($email) -or $pw.Length -eq 0) { Stop-Here 'Nothing entered. Run this again when you have it.' }
        $cred = New-Object System.Management.Automation.PSCredential($email.Trim(), $pw)
    }
    Step '4. First sync. This can take a few minutes.'
    $env:SPYPOINT_EMAIL = $cred.UserName
    $env:SPYPOINT_PASSWORD = $cred.GetNetworkCredential().Password
    & node --disable-warning=ExperimentalWarning spypoint-sync.mjs
    $ok = $LASTEXITCODE -eq 0
    $env:SPYPOINT_EMAIL = $null; $env:SPYPOINT_PASSWORD = $null
    if ($ok) { break }
    if ($try -eq 3 -or -not (Ask 'That did not work. Type the login again?')) {
        Stop-Here 'Stopped at the sync. The message above says why. Run this again to carry on.'
    }
    $cred = $null
}
$cred | Export-Clixml -LiteralPath $credPath
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'Sync-TrailCam.ps1') -Install
if ($LASTEXITCODE -ne 0) { Stop-Here 'The daily sync could not be set up.' }

# --- 5. Phone -----------------------------------------------------------------
Step '5. Your phone'
if ((Get-TailscaleState) -eq 'missing') {
    Install-App 'Tailscale.Tailscale' 'Tailscale' 'https://tailscale.com/download'
    if ((Get-TailscaleState) -eq 'missing') { Stop-Here 'Tailscale was not installed. Run this again to retry.' }
}
for ($try = 1; $try -le 5 -and (Get-TailscaleState) -ne 'Running'; $try++) {
    $tray = Join-Path $env:ProgramFiles 'Tailscale\tailscale-ipn.exe'
    if (-not (Get-Process tailscale-ipn -ErrorAction SilentlyContinue)) { Start-Process $tray }
    Say 'Sign in to Tailscale: click its icon near the clock, then Log in.' 'Yellow'
    Say 'Use the same account as on your phone.' 'Yellow'
    [void](Read-Host '  Press Enter here once you are signed in')
}
if ((Get-TailscaleState) -ne 'Running') { Stop-Here 'Tailscale is not signed in yet. Run this again once it is.' }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'Phone-Access.ps1')
if ($LASTEXITCODE -ne 0) { Stop-Here 'Phone access is not on yet. The message above says what is needed.' }

# --- 6. Awake -----------------------------------------------------------------
Step '6. Staying awake'
if (Ask 'Keep this computer from sleeping while it is plugged in? The phone needs it awake.') {
    & powercfg /change standby-timeout-ac 0
    Say 'Done. The screen still turns off as usual.' 'Green'
}

Write-Host ''
Say 'All set. TrailCam starts by itself whenever you sign in to Windows.' 'Green'
Say 'On this computer it is at http://127.0.0.1:8787'
Say 'The address for your phone is a few lines up. It is a new one: open it on the phone,'
Say 'add it to the Home Screen, turn alerts on again, then delete the old TrailCam icon.'
Say 'Then turn TrailCam off on the old computer, or tags will end up in two places.' 'Yellow'
exit 0
