# FBGB - starts Ollama with the right hardware profile (dock RTX 3080 vs laptop
# RTX 3050 Ti / CPU). Run by ollama-autostart.cmd in a loop; also used manually.
# Every restart re-detects the GPU, so plugging/unplugging the dock is picked up.
$ErrorActionPreference = 'SilentlyContinue'
. "$PSScriptRoot\gpu-common.ps1"

$profile = Get-FbgbGpuProfile
$root = Get-FbgbRepoRoot
$runtimeDir = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
$profile | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $runtimeDir 'gpu-profile.json') -Encoding UTF8

$ollamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
if (-not (Test-Path -LiteralPath $ollamaExe)) {
  $cmd = Get-Command ollama.exe -ErrorAction SilentlyContinue
  if ($cmd) { $ollamaExe = $cmd.Source }
}
if (-not (Test-Path -LiteralPath $ollamaExe)) { exit 1 }

# Ollama server settings for this GPU profile.
$env:OLLAMA_ORIGINS = '*'
$env:OLLAMA_FLASH_ATTENTION = '1'
$env:OLLAMA_KV_CACHE_TYPE = 'q8_0'
$env:OLLAMA_KEEP_ALIVE = '24h'
$env:OLLAMA_MAX_QUEUE = '64'
$env:OLLAMA_NUM_PARALLEL = "$($profile.numParallel)"

# Preload the profile model in the background as soon as the API is up.
$warmup = Join-Path $PSScriptRoot 'ollama-warmup.ps1'
if (Test-Path -LiteralPath $warmup) {
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', "`"$warmup`"", '-Model', $profile.model, '-Ctx', "$($profile.ctx)"
  ) | Out-Null
}

# Foreground: when this exits (crash or watcher restart on GPU change), the
# cmd wrapper loops and calls this script again with a fresh profile.
& $ollamaExe serve
