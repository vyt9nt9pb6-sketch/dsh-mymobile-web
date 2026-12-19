$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PidFile = Join-Path $Root 'lan-bridge.pid'
if (Test-Path $PidFile) {
  $old = Get-Content $PidFile -ErrorAction SilentlyContinue
  if ($old) {
    Stop-Process -Id ([int]$old) -Force -ErrorAction SilentlyContinue
    Write-Host ('STOPPED pid=' + $old)
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
} else { Write-Host 'NO_PID_FILE' }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'lan-forwarder\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('KILLED pid=' + $_.ProcessId) }
Write-Host 'DONE'
