foreach ($p in @(4173, 48701, 48702, 8081)) {
  Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.OwningProcess -gt 0) {
      Write-Host "Stopping port $p (PID $($_.OwningProcess))..." -ForegroundColor Yellow
      Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
}
Write-Host "Haru & llama-server (Daily/Talk) stopped." -ForegroundColor Green
