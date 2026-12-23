@echo off
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>nul || (echo Python 3.11 ou plus est necessaire : https://www.python.org & pause & exit /b 1)
where g++ >nul 2>nul || (echo g++ est necessaire pour compiler le firmware ^(MinGW-w64, par exemple via https://winlibs.com^) & pause & exit /b 1)
python -c "import fastapi, uvicorn, websockets, numpy, PIL" 2>nul || python -m pip install -r requirements.txt || (pause & exit /b 1)
python -X utf8 lancer.py
if errorlevel 1 pause
