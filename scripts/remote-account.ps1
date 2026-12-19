param([switch]$Initialize, [switch]$Show)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$dir = Join-Path $env:LOCALAPPDATA ProjectF
$file = Join-Path $dir 'remote-account.dpapi'
[IO.Directory]::CreateDirectory($dir) | Out-Null
if ($Show) {
  $bytes = [Convert]::FromBase64String([IO.File]::ReadAllText($file))
  $record = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, 'CurrentUser')) | ConvertFrom-Json
  Write-Host "ID: $($record.id)"
  Write-Host "Password: $($record.password)"
  return
}
if ($Initialize) {
  if (Test-Path -LiteralPath $file) { return }
  $bytes = New-Object byte[] 24
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $id = 'haru'
  $password = [Convert]::ToBase64String($bytes)
} else {
  $id = (Read-Host 'New login ID').Trim()
  $secret = Read-Host 'New password (12 or more characters)' -AsSecureString
  $password = [Net.NetworkCredential]::new('', $secret).Password
}
if (!$id -or $id.Length -gt 128 -or $password.Length -lt 12 -or $password.Length -gt 256) { throw 'Invalid ID or password length.' }
$json = @{id=$id; password=$password} | ConvertTo-Json -Compress
$encrypted = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($json), $null, 'CurrentUser'))
$temp = Join-Path $dir ([Guid]::NewGuid().ToString())
try {
  [IO.File]::WriteAllText($temp, $encrypted)
  if ((Test-Path $file) -and !$Initialize) { [IO.File]::Replace($temp, $file, [System.Management.Automation.Language.NullString]::Value) }
  else { [IO.File]::Move($temp, $file) }
} finally { if (Test-Path $temp) { Remove-Item -LiteralPath $temp } }
Write-Host 'External account saved for the current Windows user.'
