@echo off
setlocal
if "%~1"=="" (
  node "%~dp0scripts\run.mjs" desktop
) else (
  node "%~dp0scripts\run.mjs" %*
)
exit /b %errorlevel%
