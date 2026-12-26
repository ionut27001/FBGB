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
rem Keep the model loaded even after long idle periods (it only uses ~3.4 GB of the 10 GB).
set "OLLAMA_KEEP_ALIVE=24h"
rem RTX 3080 (10 GB): serve up to 4 posts in parallel (~1.8 req/s vs ~1.0 serial).
set "OLLAMA_NUM_PARALLEL=4"
set "OLLAMA_MAX_QUEUE=64"

rem Preload gemma3:4b in the background as soon as the API is up (no cold-start wait).
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0ollama-warmup.ps1"

:loop
"%OLLAMA_EXE%" serve
rem Small pause before restarting; if another instance holds the port, this just retries quietly.
timeout /t 5 /nobreak >nul
goto loop
