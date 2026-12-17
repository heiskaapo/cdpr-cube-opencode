@echo off
setlocal
chcp 65001 >nul
set "NODE_BIN=node"
where node >nul 2>&1 || set "NODE_BIN=C:\nvm4w\nodejs\node.exe"
"%NODE_BIN%" "%~dp0server.js" %*
if errorlevel 1 (
  echo.
  echo CDPR 3D Pilot Game exited with error %ERRORLEVEL%.
  pause
)
