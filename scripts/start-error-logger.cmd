@echo off
title FBGB Error Log Collector (127.0.0.1:17420)
echo Pornesc FBGB Error Log Collector pe http://127.0.0.1:17420 ...
node "%~dp0error-log-server.mjs"
pause
