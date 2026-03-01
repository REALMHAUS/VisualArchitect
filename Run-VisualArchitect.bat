@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
  start "Visual Architect" cmd /c "python -m http.server 8080"
  timeout /t 1 >nul
  start "" "http://localhost:8080/index.html"
  exit /b 0
)

start "" "index.html"
