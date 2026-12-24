@echo off
setlocal
cd /d "%~dp0"
python scripts\install_stemsense.py %*
pause
