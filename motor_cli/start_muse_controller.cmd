@echo off
title CDPR Muse Ember 1.1 Direct Robot Controller (8795)
cd /d "%~dp0muse_controller"
set NODE_EXE=node
where node >nul 2>nul
if errorlevel 1 set NODE_EXE=C:\nvm4w\nodejs\node.exe
echo Starting CDPR Muse Ember 1.1 Direct Controller on http://127.0.0.1:8795/ ...
start "" http://127.0.0.1:8795/
"%NODE_EXE%" server.js --live %*
pause
