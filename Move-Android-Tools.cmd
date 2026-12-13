@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
node scripts\move-android-tools.mjs
if errorlevel 1 echo Migration did not finish. Read the message above and retry.
pause
