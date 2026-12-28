@echo off
title CDPR 8-Cable StallGuard4 Zeroing & Centering Calibrator (8793)
cd /d "%~dp0cable_zero_cal"
set NODE_EXE=node
where node >nul 2>nul
if errorlevel 1 set NODE_EXE=C:\nvm4w\nodejs\node.exe
echo Starting CDPR 8-Cable StallGuard4 Auto-Calibrator on http://127.0.0.1:8793/ ...
start "" http://127.0.0.1:8793/
"%NODE_EXE%" server.js %*
pause
