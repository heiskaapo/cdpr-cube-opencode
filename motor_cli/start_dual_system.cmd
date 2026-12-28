@echo off
title CDPR Dual-System Controller (Muse Ember + Gemini Decisions 2) - 8794
cd /d "%~dp0dual_system_controller"
set NODE_EXE=node
where node >nul 2>nul
if errorlevel 1 set NODE_EXE=C:\nvm4w\nodejs\node.exe
echo Starting CDPR Dual-System Controller on http://127.0.0.1:8794/ ...
start "" http://127.0.0.1:8794/
"%NODE_EXE%" server.js %*
pause
