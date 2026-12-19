@echo off
rem CDPR Live voice agent: opens the console, then starts the server (SIM by default).
rem Live motors:  start_live_agent.cmd --live   (then press ARM LIVE in the browser)
cd /d "%~dp0live_agent"
start "" http://127.0.0.1:8790
node server.js %*
pause
