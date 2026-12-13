@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\build-apk.mjs
if errorlevel 1 (
  echo Build failed. Please read the message above and README.md.
  pause
  exit /b 1
)
pause
