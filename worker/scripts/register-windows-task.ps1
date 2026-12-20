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

$UvExe = (Get-Command uv -ErrorAction Stop).Source
$Action = New-ScheduledTaskAction `
  -Execute $UvExe `
  -Argument "run python -m dishsense_worker.daemon" `
  -WorkingDirectory $WorkerDir
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 2) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Host "Registered '$TaskName' to start at logon from $WorkerDir" -ForegroundColor Green
Write-Host "Start it now with: Start-ScheduledTask -TaskName '$TaskName'" -ForegroundColor Cyan
