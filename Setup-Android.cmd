@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22 or newer first.
  pause
  exit /b 1
)
node scripts\setup-android.mjs --build
if errorlevel 1 (
  echo Setup or build did not finish. Please read the message above.
)
pause
