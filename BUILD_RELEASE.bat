@echo off
echo ===========================================
echo  BUILDING SCANNER APP RELEASE
echo ===========================================

REM 1. Setup Python Environment
set PYTHON=c:\Proyectos\.venv\Scripts\python.exe
if not exist "%PYTHON%" (
    echo [ERROR] Python not found at %PYTHON%
    pause
    exit /b 1
)

echo [1/4] Checking/Installing PyInstaller...
"%PYTHON%" -m pip install pyinstaller

echo [2/4] Building Python Engine (engine.exe)...
if exist "engine\dist" rmdir /s /q "engine\dist"
if exist "engine\build" rmdir /s /q "engine\build"

REM Build into engine/dist/engine.exe
REM We run from root, so spec file is engine.spec
"%PYTHON%" -m PyInstaller engine.spec --distpath engine/dist --workpath engine/build --noconfirm

if not exist "engine\dist\engine.exe" (
    echo [ERROR] engine.exe build failed!
    pause
    exit /b 1
)

echo Engine build successful: engine\dist\engine.exe

echo [3/4] Building Frontend (Vite)...
call npm run build

echo [4/4] Setup completed.
echo You can now check the 'dist' folder for the installer 'Scanner App Setup 1.0.0.exe'
echo or the unpacked version in 'dist\win-unpacked\Scanner App.exe'

echo ===========================================
echo  BUILD SUCCESSFUL
echo ===========================================
pause
