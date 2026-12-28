@echo off
title CDPR Algorithmic Remote Teleop (8796)
cd /d "%~dp0teleop_controller"
start "" "http://127.0.0.1:8796/"
node server.js --live
pause
