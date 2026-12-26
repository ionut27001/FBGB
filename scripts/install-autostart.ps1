$ErrorActionPreference = 'Stop'

# Registers Windows autostart for local Ollama (needed by FBGB when provider = Ollama).
# - Scheduled task at logon (with a short delay so the desktop/GPU is ready)
# - Runs scripts\ollama-autostart.cmd, which restarts `ollama serve` if it exits
# - Falls back to a Startup-folder shortcut if task registration is not allowed

$TaskName = 'FBGB-Ollama-AutoStart'
$ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-Ollama-AutoStart.lnk'
$WrapperPath = Join-Path $PSScriptRoot 'ollama-autostart.cmd'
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

# Persistent user env vars (also useful if Ollama is started from the tray app).
$envVars = @{
  'OLLAMA_ORIGINS' = '*'
  'OLLAMA_FLASH_ATTENTION' = '1'
  'OLLAMA_KV_CACHE_TYPE' = 'q8_0'
  'OLLAMA_KEEP_ALIVE' = '24h'
  'OLLAMA_NUM_PARALLEL' = '4'
  'OLLAMA_MAX_QUEUE' = '64'
}

foreach ($entry in $envVars.GetEnumerator()) {
  [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'User')
  Set-Item -Path "Env:$($entry.Key)" -Value $entry.Value
}
Write-Output 'User environment variables updated (OLLAMA_ORIGINS, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE, OLLAMA_KEEP_ALIVE, OLLAMA_NUM_PARALLEL, OLLAMA_MAX_QUEUE).'

$taskRegistered = $false
try {
  # Remove stale registration so changes below are applied cleanly.
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  }

  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$WrapperPath`"" -WorkingDirectory $PSScriptRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  try { $trigger.Delay = 'PT20S' } catch { }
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

  Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description 'Porneste automat serverul local Ollama la logon, cu optimizari RTX 3050 Ti si CORS pentru extensia FBGB.' `
    -Force | Out-Null

  $taskRegistered = $true
  if (Test-Path -LiteralPath $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force -ErrorAction SilentlyContinue
  }
  $taskInfo = Get-ScheduledTask -TaskName $TaskName
  Write-Output "ScheduledTask '$TaskName' registered (State: $($taskInfo.State), trigger: AtLogOn + 20s delay, auto-restart)."
} catch {
  Write-Warning "Register-ScheduledTask failed ($($_.Exception.Message)); falling back to Startup shortcut..."
}

if (-not $taskRegistered) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut($ShortcutPath)
  $lnk.TargetPath = 'cmd.exe'
  $lnk.Arguments = "/c `"$WrapperPath`""
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.WindowStyle = 7
  $lnk.Description = 'FBGB Ollama Auto-Start'
  $lnk.Save()
  Write-Output "Fallback Startup shortcut created at '$ShortcutPath'."
}

# Start now if nothing is listening yet (and wait for the API to answer).
function Test-OllamaApi {
  try {
    $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -ErrorAction Stop
    return $tags
  } catch {
    return $null
  }
}

$tags = Test-OllamaApi
if (-not $tags) {
  if ($taskRegistered) {
    Start-ScheduledTask -TaskName $TaskName
  } else {
    Start-Process -FilePath 'cmd.exe' -ArgumentList "/c `"$WrapperPath`"" -WindowStyle Hidden
  }
  for ($i = 0; $i -lt 20 -and -not $tags; $i++) {
    Start-Sleep -Seconds 1
    $tags = Test-OllamaApi
  }
}

if ($tags) {
  Write-Output "Ollama ruleaza pe 127.0.0.1:11434 (modele: $((($tags.models | ForEach-Object { $_.name }) -join ', ')))."
} else {
  Write-Warning 'Ollama nu a raspuns inca pe 127.0.0.1:11434. Verifica manual: ollama serve'
}
