@echo off
setlocal
set "NODE_BIN=node"
where node >nul 2>&1 || set "NODE_BIN=C:\nvm4w\nodejs\node.exe"
start "" "http://127.0.0.1:8778/"
"%NODE_BIN%" "%~dp0board_diag\server.js" %*
