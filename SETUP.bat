@echo off
echo ===================================
echo   Scanner App - Setup Assistant
echo ===================================
echo.

echo [1/3] Installing Node.js dependencies...
call npm install
if %errorlevel% neq 0 (
    echo Error installing npm dependencies.
    pause
    exit /b %errorlevel%
)

echo.
echo [2/3] Installing Python dependencies...
python -m pip install -r engine/requirements.txt
if %errorlevel% neq 0 (
    echo Error installing Python dependencies. Make sure Python is in your PATH.
    pause
    exit /b %errorlevel%
)

echo.
echo [3/3] Checking for Poppler...
if exist "engine\vendor\poppler\bin" (
    echo Poppler found.
) else (
    echo [WARNING] Poppler not found in engine/vendor/poppler
    echo You must download Poppler for Windows and extract it there
    echo so that 'engine\vendor\poppler\bin' exists.
    echo.
    echo Download: https://github.com/oschwartz10612/poppler-windows/releases/
)

echo.
echo ===================================
echo Setup Complete!
echo To start the app, run: npm start
echo ===================================
pause
