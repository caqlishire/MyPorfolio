@echo off
cd /d "%~dp0"
set "PY=python"
if exist pyenv.cmd call pyenv.cmd
if not exist local.ini (
  copy local.example.ini local.ini >nul
  echo Created local.ini - set your admin_password in it, save, then run this again.
  notepad local.ini
  pause
  exit /b 1
)
echo Installing requirements (first time only)...
"%PY%" -m pip install --quiet --disable-pip-version-check -r requirements-local.txt
"%PY%" run_local.py
pause
