@echo off
chcp 65001 >nul
cd /d "%~dp0"
call npm.cmd run release:local
if errorlevel 1 (
  echo Release failed. See docs/release.md.
  pause
  exit /b 1
)
pause
