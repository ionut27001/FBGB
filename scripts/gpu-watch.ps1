# FBGB - watches the GPU situation (dock RTX 3080 connected or not) and exposes
# the current hardware profile to the extension on http://127.0.0.1:17422/gpu.
#
# When the GPU set changes (dock plugged/unplugged), Ollama is restarted through
# the autostart wrapper so it picks up the right OLLAMA_NUM_PARALLEL and model.
# Runs at logon as scheduled task FBGB-GpuWatch.
$ErrorActionPreference = 'SilentlyContinue'
. "$PSScriptRoot\gpu-common.ps1"

$root = Get-FbgbRepoRoot
$runtimeDir = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
$statePath = Join-Path $runtimeDir 'gpu-profile.json'
$logPath = Join-Path $runtimeDir 'gpu-watch.log'
$Port = 17422

function Write-WatchLog([string]$msg) {
  try {
    Add-Content -Path $logPath -Value ("{0} {1}" -f (Get-Date).ToString('o'), $msg) -Encoding UTF8
  } catch {}
}

$current = Get-FbgbGpuProfile
$current | ConvertTo-Json -Depth 6 | Set-Content -Path $statePath -Encoding UTF8
$lastProfile = $current.profile
$lastCheck = Get-Date
Write-WatchLog ("watcher started; profile={0}; gpus={1}; parallel={2}" -f $current.profile, (($current.gpus | ForEach-Object { "$($_.name) $($_.vramMB)MB" }) -join '; '), $current.numParallel)

$listener = $null
try {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
  $listener.Start()
  Write-WatchLog "status endpoint: http://127.0.0.1:$Port/gpu"
} catch {
  Write-WatchLog "could not bind port ${Port}: $($_.Exception.Message)"
  $listener = $null
}

function Send-Json($client, [string]$json) {
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $head = "HTTP/1.1 200 OK`r`nContent-Type: application/json; charset=utf-8`r`nAccess-Control-Allow-Origin: *`r`nCache-Control: no-store`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n"
    $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream = $client.GetStream()
    $stream.Write($hb, 0, $hb.Length)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
  } catch {}
  try { $client.Close() } catch {}
}

while ($true) {
  $now = Get-Date
  if (($now - $lastCheck).TotalSeconds -ge 5) {
    $lastCheck = $now
    $p = Get-FbgbGpuProfile

    # Guard against a transient nvidia-smi hiccup (e.g. right during undock):
    # re-check once before downgrading to CPU.
    if ($p.profile -eq 'cpu' -and $lastProfile -ne 'cpu') {
      Start-Sleep -Milliseconds 1500
      $p = Get-FbgbGpuProfile
    }

    if ($p.profile -ne $lastProfile -or $p.vramMB -ne $current.vramMB) {
      $changed = $p.profile -ne $lastProfile
      $lastProfile = $p.profile
      $current = $p
      $current | ConvertTo-Json -Depth 6 | Set-Content -Path $statePath -Encoding UTF8
      if ($changed) {
        Write-WatchLog ("GPU profile changed -> {0} ({1}); restarting Ollama" -f $p.profile, (($p.gpus | ForEach-Object { "$($_.name) $($_.vramMB)MB" }) -join '; '))
        # Killing Ollama lets the cmd wrapper re-run ollama-launch.ps1, which
        # re-detects the GPU and sets OLLAMA_NUM_PARALLEL + warmup model.
        Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('ollama.exe', 'llama-server.exe') } | ForEach-Object {
          Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 2
        try {
          $task = Get-ScheduledTask -TaskName 'FBGB-Ollama-AutoStart' -ErrorAction Stop
          if ($task.State -ne 'Running') { Start-ScheduledTask -TaskName 'FBGB-Ollama-AutoStart' }
        } catch {}
      }
    } else {
      $current = $p
    }
  }

  if ($listener) {
    try {
      if ($listener.Pending()) {
        $client = $listener.AcceptTcpClient()
        $client.ReceiveTimeout = 800
        try {
          $stream = $client.GetStream()
          $buf = New-Object byte[] 2048
          $null = $stream.Read($buf, 0, $buf.Length)
        } catch {}
        Send-Json $client ($current | ConvertTo-Json -Depth 6 -Compress)
      }
    } catch {
      try { if ($client) { $client.Close() } } catch {}
    }
  }

  Start-Sleep -Milliseconds 120
}
