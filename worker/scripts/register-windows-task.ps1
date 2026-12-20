<#
.SYNOPSIS
  Registers or removes the DishSense idle-aware worker Windows logon scheduled task.
#>
param(
  [switch]$Unregister
)

$ErrorActionPreference = "Stop"
$TaskName = "DishSenseWorker"
$WorkerDir = (Resolve-Path "$PSScriptRoot\..").Path

if ($Unregister) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'." -ForegroundColor Green
  } else {
    Write-Host "Task '$TaskName' is not registered."
  }
  exit 0
}

$PythonW = Join-Path $WorkerDir ".venv\Scripts\pythonw.exe"
if (Test-Path $PythonW) {
  $Action = New-ScheduledTaskAction `
    -Execute $PythonW `
    -Argument "-m dishsense_worker.daemon" `
    -WorkingDirectory $WorkerDir
  $LaunchDesc = "$PythonW -m dishsense_worker.daemon (silent, no console window)"
} else {
  $UvExe = (Get-Command uv -ErrorAction Stop).Source
  $Action = New-ScheduledTaskAction `
    -Execute $UvExe `
    -Argument "run python -m dishsense_worker.daemon" `
    -WorkingDirectory $WorkerDir
  $LaunchDesc = "$UvExe run python -m dishsense_worker.daemon"
}

$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Principal = New-ScheduledTaskPrincipal `
  -UserId $env:USERNAME `
  -LogonType Interactive `
  -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 2) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Principal $Principal `
  -Settings $Settings `
  -Force | Out-Null

Write-Host "Registered '$TaskName' to start at logon ($LaunchDesc)" -ForegroundColor Green
Write-Host "Logs: $WorkerDir\cache\worker.log" -ForegroundColor Cyan
Write-Host "Start it now with: Start-ScheduledTask -TaskName '$TaskName'" -ForegroundColor Cyan
