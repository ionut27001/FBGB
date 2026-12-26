@echo off
rem FBGB - keeps the local Ollama server running (started automatically at logon).
rem Restarts it automatically if the process exits or crashes.
setlocal
set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if not exist "%OLLAMA_EXE%" for /f "delims=" %%I in ('where ollama.exe 2^>nul') do set "OLLAMA_EXE=%%I"
if not exist "%OLLAMA_EXE%" exit /b 1

set "OLLAMA_ORIGINS=*"
set "OLLAMA_FLASH_ATTENTION=1"
set "OLLAMA_KV_CACHE_TYPE=q8_0"
set "OLLAMA_KEEP_ALIVE=15m"

:loop
"%OLLAMA_EXE%" serve
rem Small pause before restarting; if another instance holds the port, this just retries quietly.
timeout /t 5 /nobreak >nul
goto loop
