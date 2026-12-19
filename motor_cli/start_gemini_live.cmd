@echo off
setlocal
chcp 65001 >nul
set "NODE_BIN=node"
where node >nul 2>&1 || set "NODE_BIN=C:\nvm4w\nodejs\node.exe"
set "MODE_FLAG=--live"
echo(%*| findstr /i /c:"--sim" >nul && set "MODE_FLAG="
set "OPEN_UI=1"
echo(%*| findstr /i /c:"--check" >nul && set "OPEN_UI=0"
echo(%*| findstr /i /c:"--no-browser" >nul && set "OPEN_UI=0"
if "%OPEN_UI%"=="1" start "" http://127.0.0.1:8791
"%NODE_BIN%" "%~dp0gemini_live_agent\server.js" %MODE_FLAG% %*
exit /b %ERRORLEVEL%
