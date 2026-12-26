# FBGB - preloads the local model right after Ollama starts at logon, so the
# first Facebook post does not pay the ~7s cold model load.
# Waits for the API, then sends a tiny request with a long keep_alive.
$ErrorActionPreference = 'SilentlyContinue'
$model = 'gemma3:4b'
$base = 'http://127.0.0.1:11434'

for ($i = 0; $i -lt 60; $i++) {
  try {
    $tags = Invoke-RestMethod -Uri "$base/api/tags" -TimeoutSec 2 -ErrorAction Stop
    if ($tags -and $tags.models) { break }
  } catch {
    Start-Sleep -Seconds 2
  }
}

$hasModel = $false
try {
  $tags = Invoke-RestMethod -Uri "$base/api/tags" -TimeoutSec 3 -ErrorAction Stop
  foreach ($m in $tags.models) {
    if ($m.name -eq $model -or $m.name -like "$model*") { $hasModel = $true }
  }
} catch {}
if (-not $hasModel) { exit 0 }

$body = @{
  model = $model
  prompt = 'ok'
  stream = $false
  keep_alive = '24h'
  # Same context size as the extension uses, so the first real post does not
  # trigger a model reload (that reload was a ~15-20s stall).
  options = @{ num_predict = 1; num_ctx = 4096 }
} | ConvertTo-Json -Depth 4 -Compress

try {
  Invoke-RestMethod -Uri "$base/api/generate" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 120 -ErrorAction Stop | Out-Null
} catch {}
