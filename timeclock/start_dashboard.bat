@echo off
title Time Clock Dashboard
cd /d "%~dp0"
echo Starting the Time Clock dashboard at http://localhost:8000 and https://shire.ink
echo Keep this window open. Close it to stop.
start "" /min cmd /c "timeout /t 4 >nul & start http://localhost:8000"
".venv\Scripts\python.exe" run_dashboard.py --tunnel %*
pause
