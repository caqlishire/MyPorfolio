@echo off
cd /d "%~dp0"
if not exist local.ini (
  copy local.example.ini local.ini >nul
  echo Created local.ini - set your admin_password in it, save, then run this again.
  notepad local.ini
  pause
  exit /b 1
)
echo Installing requirements (first time only)...
python -m pip install --quiet -r requirements-local.txt
python run_local.py
pause
