@echo off
title FBGB - Ollama Server (CORS & RTX 3050 Ti optimized)
echo Starting Ollama with CORS enabled and 4GB VRAM optimizations...
set OLLAMA_ORIGINS=*
set OLLAMA_FLASH_ATTENTION=1
set OLLAMA_KV_CACHE_TYPE=q8_0
ollama serve
pause
