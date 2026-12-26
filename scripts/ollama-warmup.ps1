# FBGB - preloads the local model right after Ollama starts, so the first
# Facebook post does not pay the cold model load. Waits for the API, then sends
# a tiny request with the same context size the extension uses.
param(
  [string]$Model = 'gemma3:4b',
  [int]$Ctx = 4096
)

$ErrorActionPreference = 'SilentlyContinue'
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
    if ($m.name -eq $Model -or $m.name -like "$Model*") { $hasModel = $true }
  }
} catch {}
if (-not $hasModel) { exit 0 }

$body = @{
  model = $Model
  prompt = 'ok'
  stream = $false
  keep_alive = '24h'
  options = @{ num_predict = 1; num_ctx = $Ctx }
} | ConvertTo-Json -Depth 4 -Compress

try {
  Invoke-RestMethod -Uri "$base/api/generate" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 180 -ErrorAction Stop | Out-Null
} catch {}
