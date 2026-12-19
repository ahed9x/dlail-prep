@echo off
title Dalil Prep - Digital SAT Suite
cd /d "%~dp0"

echo ============================================================
echo           Dalil Prep Digital SAT Suite
echo ============================================================
echo.

:: Detect Python
set "PY_CMD="
python --version >nul 2>&1
if not errorlevel 1 (
    set "PY_CMD=python"
) else (
    py -3 --version >nul 2>&1
    if not errorlevel 1 (
        set "PY_CMD=py -3"
    )
)

if "%PY_CMD%"=="" (
    echo [ERROR] Python was not found in your PATH!
    echo Please install Python 3.10 or higher from https://python.org
    echo and ensure "Add Python to PATH" is checked during installation.
    echo.
    pause
    exit /b 1
)

echo [*] Python detected:
%PY_CMD% --version
echo.

:: Verify required packages
%PY_CMD% -c "import fastapi, uvicorn, httpx" >nul 2>&1
if errorlevel 1 (
    echo [*] Installing required dependencies: fastapi, uvicorn, httpx
    %PY_CMD% -m pip install fastapi uvicorn httpx
)

echo [*] Launching Dalil Prep on 0.0.0.0:8000 (Available across your Wi-Fi)...
echo [*] Opening browser in 2 seconds...
echo.

:: Launch browser in background after 2 seconds
start "" powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process http://localhost:8000"

:: Launch FastAPI server
%PY_CMD% -u app.py

:: If the server terminates, keep window open to show error
echo.
echo ============================================================
echo Server stopped.
echo ============================================================
pause
