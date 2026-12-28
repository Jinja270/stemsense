@echo off
setlocal
cd /d "%~dp0"

set "USE_CONSOLE=0"
for %%A in (%*) do (
  if /I "%%~A"=="--console" set "USE_CONSOLE=1"
  if /I "%%~A"=="--print-browser" set "USE_CONSOLE=1"
  if /I "%%~A"=="--help" set "USE_CONSOLE=1"
  if /I "%%~A"=="-h" set "USE_CONSOLE=1"
)

if "%USE_CONSOLE%"=="1" (
  if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
  ) else (
    python "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
  )
  exit /b %ERRORLEVEL%
)

if exist ".venv\Scripts\pythonw.exe" (
  start "" ".venv\Scripts\pythonw.exe" "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
) else (
  where pythonw.exe >nul 2>nul
  if not errorlevel 1 (
    start "" pythonw.exe "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
  ) else if exist ".venv\Scripts\python.exe" (
    start "" ".venv\Scripts\python.exe" "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
  ) else (
    start "" python.exe "launch_stemsense.py" --edition teacher --lan --api-port 8000 --web-port 3000 %*
  )
)
exit /b 0
