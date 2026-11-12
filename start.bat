@echo off
echo ==============================================
echo              Launching moosik
echo ==============================================
start "moosik Backend (FastAPI)" cmd /c "%~dp0backend\run_backend.bat"
start "moosik Frontend (Next.js)" cmd /c "%~dp0frontend\run_frontend.bat"
echo moosik is starting up!
echo Backend:  http://127.0.0.1:8000
echo Frontend: http://localhost:3000
