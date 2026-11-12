@echo off
cd /d "%~dp0"
set PYTHONPATH=%~dp0
echo Starting moosik FastAPI Backend on http://127.0.0.1:8000...
.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
pause
