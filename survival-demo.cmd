@echo off
cd /d "%~dp0"
chcp 65001 >nul
if not exist node_modules\mineflayer (
  call npm.cmd ci --ignore-scripts --no-fund
  if errorlevel 1 goto done
)
node survival.js --demo
:done
pause
