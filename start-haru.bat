@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-haru.ps1"
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start Haru. See message above.
  pause
)
