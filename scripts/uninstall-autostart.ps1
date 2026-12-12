$ErrorActionPreference = 'SilentlyContinue'

$TaskName = 'FBGB-Ollama-AutoStart'
$ShortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\FBGB-Ollama-AutoStart.lnk'

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "ScheduledTask '$TaskName' removed."
} else {
  Write-Output "ScheduledTask '$TaskName' not found."
}

if (Test-Path -LiteralPath $ShortcutPath) {
  Remove-Item -LiteralPath $ShortcutPath -Force
  Write-Output "Startup shortcut '$ShortcutPath' removed."
}
