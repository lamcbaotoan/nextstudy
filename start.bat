@echo off
cd /d "%~dp0"
echo Dang khoi dong Tool On Tap Thi tai http://127.0.0.1:8000 ...
".venv\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port 8000
pause
