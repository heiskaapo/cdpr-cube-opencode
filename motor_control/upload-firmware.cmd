@echo off
setlocal
echo Keep the 12 V supply OFF. The XIAO must be disconnected from both drivers.
echo Plug the isolated XIAO into this computer by USB only.
choice /C YN /M "Is the XIAO isolated and connected by USB only"
if errorlevel 2 exit /b 1

set "CLI=%LOCALAPPDATA%\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
if not exist "%CLI%" (
    echo Arduino CLI not found. Open stepper_control.ino in Arduino IDE instead.
    pause
    exit /b 1
)

node "%~dp0upload-firmware.js" "%CLI%"
set "RESULT=%ERRORLEVEL%"
pause
exit /b %RESULT%
