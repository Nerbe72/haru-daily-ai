$ErrorActionPreference = 'Stop'
$target = 'http://127.0.0.1:4174'
$cli = (Get-Command tailscale.exe -ErrorAction SilentlyContinue).Source
if (!$cli) { $cli = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe' }
if (!(Test-Path -LiteralPath $cli)) { throw 'Install Tailscale on the PC and phone, then sign in to the same tailnet.' }
$health = Invoke-RestMethod "$target/remote-health" -TimeoutSec 4
if ($health.service -ne 'projectf-auth-gateway') { throw 'Start the updated Haru server first.' }
$status = & $cli status --json | ConvertFrom-Json
if ($status.BackendState -ne 'Running') { throw 'Sign in to Tailscale on this PC and connect first.' }
& "$PSScriptRoot/remote-account.ps1" -Initialize
Write-Host 'Open the displayed HTTPS URL on your phone while Tailscale is connected. Ctrl+C stops sharing.'
& $cli serve --https=4175 $target
exit $LASTEXITCODE
