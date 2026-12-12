$ErrorActionPreference = 'Stop'

$TaskName = 'FBGB-Ollama-AutoStart'
$ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-Ollama-AutoStart.lnk'
$OllamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'

if (-not (Test-Path -LiteralPath $OllamaExe)) {
  $cmd = Get-Command ollama.exe -ErrorAction SilentlyContinue
  if ($cmd) {
    $OllamaExe = $cmd.Source
  }
}

if (-not (Test-Path -LiteralPath $OllamaExe)) {
  throw "ollama.exe nu a fost gasit la '$OllamaExe'."
}

$envVars = @{
  'OLLAMA_ORIGINS' = '*'
  'OLLAMA_FLASH_ATTENTION' = '1'
  'OLLAMA_KV_CACHE_TYPE' = 'q8_0'
  'OLLAMA_KEEP_ALIVE' = '15m'
}

foreach ($entry in $envVars.GetEnumerator()) {
  [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'User')
  Set-Item -Path "Env:$($entry.Key)" -Value $entry.Value
}
Write-Output "User environment variables updated (OLLAMA_ORIGINS, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE, OLLAMA_KEEP_ALIVE)."

$taskRegistered = $false
try {
  $action = New-ScheduledTaskAction -Execute $OllamaExe -Argument 'serve'
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -Hidden

  Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description 'Porneste automat serverul local Ollama cu optimizari RTX 3050 Ti si CORS pentru extensia FBGB.' `
    -Force | Out-Null

  $taskRegistered = $true
  if (Test-Path -LiteralPath $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force -ErrorAction SilentlyContinue
  }
  $taskInfo = Get-ScheduledTask -TaskName $TaskName
  Write-Output "ScheduledTask '$TaskName' registered (State: $($taskInfo.State))."
} catch {
  Write-Warning "Register-ScheduledTask failed ($($_.Exception.Message)); falling back to Startup shortcut..."
}

if (-not $taskRegistered) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut($ShortcutPath)
  $lnk.TargetPath = $OllamaExe
  $lnk.Arguments = 'serve'
  $lnk.WorkingDirectory = Split-Path -Parent $OllamaExe
  $lnk.WindowStyle = 7
  $lnk.Description = 'FBGB Ollama Auto-Start'
  $lnk.Save()
  Write-Output "Fallback Startup shortcut created at '$ShortcutPath'."
}

$running = $false
try {
  $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -ErrorAction Stop
  $running = $true
  Write-Output "Ollama is already running on 127.0.0.1:11434 (models: $(($tags.models | ForEach-Object { $_.name }) -join ', '))."
} catch {
  $running = $false
}

if (-not $running) {
  Start-Process -FilePath $OllamaExe -ArgumentList 'serve' -WindowStyle Hidden
  Start-Sleep -Seconds 2
  $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 5 -ErrorAction Stop
  Write-Output "Started Ollama on 127.0.0.1:11434 (models: $(($tags.models | ForEach-Object { $_.name }) -join ', '))."
}
