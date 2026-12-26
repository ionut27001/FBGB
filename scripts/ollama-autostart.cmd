@echo off
rem FBGB - keeps the local Ollama server running (started automatically at logon).
rem Restarts it automatically if the process exits or crashes.
rem The GPU profile (dock RTX 3080 vs laptop RTX 3050 Ti / CPU) is re-detected on
rem every restart by ollama-launch.ps1, so plugging/unplugging the dock works.
setlocal

:loop
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0ollama-launch.ps1"
rem Small pause before restarting; if another instance holds the port, this just retries quietly.
timeout /t 5 /nobreak >nul
goto loop
