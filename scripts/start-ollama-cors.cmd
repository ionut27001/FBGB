@echo off
rem Manual start of Ollama for FBGB: detects the GPU (dock RTX 3080 vs laptop
rem RTX 3050 Ti), sets the right parallel slots and preloads the profile model.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0ollama-launch.ps1"
