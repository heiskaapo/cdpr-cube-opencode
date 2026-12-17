@echo off
setlocal
chcp 65001 >nul
set "NODE_BIN=node"
where node >nul 2>&1 || set "NODE_BIN=C:\nvm4w\nodejs\node.exe"
"%NODE_BIN%" "%~dp0tension_cli.js" %*
if errorlevel 1 (
  echo.
  echo Cable Tension CLI exited with error %ERRORLEVEL%.
  pause
)
