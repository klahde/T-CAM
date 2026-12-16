# Run-App.ps1 - keep TrailCam running for the phone. Started by the "TrailCam app"
# scheduled task, which Phone-Access.ps1 sets up.
#
# Task Scheduler's own "restart on failure" covers a task that will not start, not
# a program that stops an hour later, so the loop is here. Each stop is written to
# spypoint-data\app.log with anything the server said on its way out.

param([int]$Port = 8787)

Set-Location -LiteralPath $PSScriptRoot
$log = Join-Path $PSScriptRoot 'spypoint-data\app.log'
$node = (Get-Command node).Source
function Note($text) { Add-Content -LiteralPath $log -Encoding UTF8 -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $text) }

while ($true) {
    if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 1MB) { Remove-Item -LiteralPath $log }
    Note 'Started.'
    $said = & $node --disable-warning=ExperimentalWarning serve.mjs --host 127.0.0.1 --port $Port 2>&1 |
        ForEach-Object { "$_" } | Select-Object -Last 15
    Note "Stopped, code $LASTEXITCODE. Starting again in 15 seconds."
    if ($LASTEXITCODE -ne 0) { $said | ForEach-Object { Note "  $_" } }
    Start-Sleep -Seconds 15
}
