@echo off
setlocal
cd /d "%~dp0"

set "SCRIPT=%~dp0scripts\install_windows.ps1"
if not exist "%SCRIPT%" (
  echo ERROR: Installer script not found at "%SCRIPT%".
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
set "EXIT_CODE=%ERRORLEVEL%"

if "%~1"=="" (
  echo.
  pause
)
exit /b %EXIT_CODE%
