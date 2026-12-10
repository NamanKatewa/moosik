@echo off
setlocal
if "%~1"=="" (
  node "%~dp0scripts\run.mjs" dev
) else (
  node "%~dp0scripts\run.mjs" %*
)
exit /b %errorlevel%
