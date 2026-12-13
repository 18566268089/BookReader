@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo Enter the HTTP/Mixed proxy address shown in your proxy app.
echo Example: http://127.0.0.1:7890  - use your actual port.
set /p "BOOKREADER_PROXY=Proxy address: "
if not defined BOOKREADER_PROXY (
  echo No proxy address was entered.
  pause
  exit /b 1
)
node scripts\setup-android.mjs --build
pause
endlocal
