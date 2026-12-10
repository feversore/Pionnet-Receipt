@echo off
setlocal
cd /d "%~dp0"
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo This test requires Node.js and npm.
  pause
  exit /b 1
)
if not exist "node_modules\sql.js\package.json" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
call npm.cmd run test:login-ui
if errorlevel 1 pause
