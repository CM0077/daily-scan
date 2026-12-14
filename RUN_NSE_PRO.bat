@echo off
cd /d "%~dp0"
start "NSE Scanner" cmd /k python nse_live_screener.py --cloud ^& python report.py
start "NSE Dashboard" cmd /k python dashboard.py
timeout /t 3 /nobreak >nul
start http://127.0.0.1:8765
