$ErrorActionPreference = 'SilentlyContinue'

$TaskNames = @('FBGB-Ollama-AutoStart', 'FBGB-GpuWatch')
$ShortcutPaths = @(
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-Ollama-AutoStart.lnk'),
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-GpuWatch.lnk')
)

foreach ($TaskName in $TaskNames) {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($task) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Output "ScheduledTask '$TaskName' removed."
  } else {
    Write-Output "ScheduledTask '$TaskName' not found."
  }
}

foreach ($ShortcutPath in $ShortcutPaths) {
  if (Test-Path -LiteralPath $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force
    Write-Output "Startup shortcut '$ShortcutPath' removed."
  }
}

Write-Output 'Nota: procesele Ollama deja pornite nu sunt oprite; opreste-le manual daca vrei (Stop-Process -Name ollama,llama-server).'
