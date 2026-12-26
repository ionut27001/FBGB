$ErrorActionPreference = 'Stop'

# Registers Windows autostart for local Ollama (needed by FBGB when provider = Ollama).
# - FBGB-Ollama-AutoStart : runs scripts\ollama-autostart.cmd, which calls
#   ollama-launch.ps1 (GPU detection + correct OLLAMA_NUM_PARALLEL + model warmup)
#   and restarts `ollama serve` if it exits.
# - FBGB-GpuWatch         : watches the GPU (dock RTX 3080 connected or not),
#   restarts Ollama when the dock is plugged/unplugged, and exposes the current
#   hardware profile to the extension on http://127.0.0.1:17422/gpu.
# Falls back to Startup-folder shortcuts if task registration is not allowed.

$TaskName = 'FBGB-Ollama-AutoStart'
$WatchTaskName = 'FBGB-GpuWatch'
$ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-Ollama-AutoStart.lnk'
$WatchShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-GpuWatch.lnk'
$WrapperPath = Join-Path $PSScriptRoot 'ollama-autostart.cmd'
$WatchScript = Join-Path $PSScriptRoot 'gpu-watch.ps1'
$OllamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'

if (-not (Test-Path -LiteralPath $OllamaExe)) {
  $cmd = Get-Command ollama.exe -ErrorAction SilentlyContinue
  if ($cmd) {
    $OllamaExe = $cmd.Source
  }
}

if (-not (Test-Path -LiteralPath $OllamaExe)) {
  throw "ollama.exe nu a fost gasit la '$OllamaExe'. Instaleaza Ollama mai intai."
}

if (-not (Test-Path -LiteralPath $WrapperPath)) {
  throw "Wrapper-ul '$WrapperPath' lipseste (scripts\ollama-autostart.cmd)."
}
if (-not (Test-Path -LiteralPath $WatchScript)) {
  throw "Scriptul '$WatchScript' lipseste (scripts\gpu-watch.ps1)."
}

# Persistent user env vars (safe fallbacks; ollama-launch.ps1 sets the real
# per-profile values, including OLLAMA_NUM_PARALLEL = 4 on the dock / 2 on laptop).
$envVars = @{
  'OLLAMA_ORIGINS' = '*'
  'OLLAMA_FLASH_ATTENTION' = '1'
  'OLLAMA_KV_CACHE_TYPE' = 'q8_0'
  'OLLAMA_KEEP_ALIVE' = '24h'
  'OLLAMA_MAX_QUEUE' = '64'
}
foreach ($entry in $envVars.GetEnumerator()) {
  [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'User')
  Set-Item -Path "Env:$($entry.Key)" -Value $entry.Value
}
# OLLAMA_NUM_PARALLEL is now chosen per profile by ollama-launch.ps1; remove a
# stale static value so it cannot confuse a manual `ollama serve`.
[Environment]::SetEnvironmentVariable('OLLAMA_NUM_PARALLEL', $null, 'User')
Write-Output 'User environment variables updated (OLLAMA_ORIGINS, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE, OLLAMA_KEEP_ALIVE, OLLAMA_MAX_QUEUE).'

function Register-FbgbTask {
  param(
    [string]$Name,
    [string]$Execute,
    [string]$Arguments,
    [string]$Description,
    [string]$Delay = 'PT20S'
  )
  if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
  }
  $action = New-ScheduledTaskAction -Execute $Execute -Argument $Arguments -WorkingDirectory $PSScriptRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  try { $trigger.Delay = $Delay } catch { }
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew `
    -Hidden
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $Description -Force | Out-Null
}

$tasksRegistered = $true
try {
  Register-FbgbTask -Name $TaskName -Execute 'cmd.exe' -Arguments "/c `"$WrapperPath`"" `
    -Description 'FBGB: porneste Ollama la logon; profil GPU auto (dock RTX 3080 / laptop RTX 3050 Ti) + CORS.' -Delay 'PT20S'
  Register-FbgbTask -Name $WatchTaskName -Execute 'powershell.exe' `
    -Arguments "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$WatchScript`"" `
    -Description 'FBGB: urmareste GPU (dock RTX 3080 conectat/deconectat), reporneste Ollama la schimbare si expune profilul hardware pe 127.0.0.1:17422.' -Delay 'PT25S'
  Write-Output "ScheduledTask '$TaskName' registered (AtLogOn + 20s, auto-restart)."
  Write-Output "ScheduledTask '$WatchTaskName' registered (AtLogOn + 25s, GPU watch + status endpoint)."
  foreach ($p in @($ShortcutPath, $WatchShortcutPath)) {
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }
  }
} catch {
  $tasksRegistered = $false
  Write-Warning "Register-ScheduledTask failed ($($_.Exception.Message)); falling back to Startup shortcuts..."
}

if (-not $tasksRegistered) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut($ShortcutPath)
  $lnk.TargetPath = 'cmd.exe'
  $lnk.Arguments = "/c `"$WrapperPath`""
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.WindowStyle = 7
  $lnk.Description = 'FBGB Ollama Auto-Start'
  $lnk.Save()
  $lnk2 = $wsh.CreateShortcut($WatchShortcutPath)
  $lnk2.TargetPath = 'powershell.exe'
  $lnk2.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$WatchScript`""
  $lnk2.WorkingDirectory = $PSScriptRoot
  $lnk2.WindowStyle = 7
  $lnk2.Description = 'FBGB GPU Watch'
  $lnk2.Save()
  Write-Output "Fallback Startup shortcuts created: '$ShortcutPath', '$WatchShortcutPath'."
}

function Test-OllamaApi {
  try {
    $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -ErrorAction Stop
    return $tags
  } catch {
    return $null
  }
}
function Test-GpuEndpoint {
  try {
    $p = Invoke-RestMethod -Uri 'http://127.0.0.1:17422/gpu' -TimeoutSec 2 -ErrorAction Stop
    if ($p -and $p.profile) { return $p }
  } catch { }
  return $null
}

# Ensure the watcher is running (it also starts Ollama if needed).
if ($tasksRegistered) {
  try {
    $w = Get-ScheduledTask -TaskName $WatchTaskName -ErrorAction SilentlyContinue
    if ($w -and $w.State -ne 'Running') { Start-ScheduledTask -TaskName $WatchTaskName }
  } catch {}
}

$tags = Test-OllamaApi
if (-not $tags) {
  if ($tasksRegistered) {
    Start-ScheduledTask -TaskName $TaskName
  } else {
    Start-Process -FilePath 'cmd.exe' -ArgumentList "/c `"$WrapperPath`"" -WindowStyle Hidden
  }
  for ($i = 0; $i -lt 25 -and -not $tags; $i++) {
    Start-Sleep -Seconds 1
    $tags = Test-OllamaApi
  }
}

$gpu = $null
for ($i = 0; $i -lt 10 -and -not $gpu; $i++) {
  $gpu = Test-GpuEndpoint
  if (-not $gpu) { Start-Sleep -Seconds 1 }
}

if ($tags) {
  $names = ($tags.models | ForEach-Object { $_.name }) -join ', '
  if ($gpu) {
    Write-Output "Ollama ruleaza pe 127.0.0.1:11434 (modele: $names)."
    Write-Output "Profil hardware detectat: $($gpu.profile) - $($gpu.label); model=$($gpu.model); vision=$($gpu.vision); paralel=$($gpu.numParallel); batch=$($gpu.batch)."
  } else {
    Write-Output "Ollama ruleaza pe 127.0.0.1:11434 (modele: $names)."
    Write-Warning 'Endpoint-ul de profil GPU (127.0.0.1:17422) nu raspunde inca; extensia va folosi setarile manuale pana apare.'
  }
} else {
  Write-Warning 'Ollama nu a raspuns inca pe 127.0.0.1:11434. Verifica manual: ollama serve'
}
