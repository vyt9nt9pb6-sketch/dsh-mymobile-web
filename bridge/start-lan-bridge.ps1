$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Forwarder = Join-Path $Root 'lan-forwarder.mjs'
$PidFile = Join-Path $Root 'lan-bridge.pid'
$CandFile = Join-Path $Root 'upstream-candidates.json'
$Port = 38481
$ports = @()
try { $ports = @(Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique) } catch {}
$ports | ConvertTo-Json | Set-Content -Encoding UTF8 $CandFile
$up = $null
foreach ($p in $ports) {
  try {
    $r = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/kwok-mobile/v1/hello" -f $p) -UseBasicParsing -TimeoutSec 1
    if ($r.StatusCode -eq 200 -and $r.Content -match 'kwok-mobile/1') { $up = $p; break }
  } catch {}
}
if ($up) {
  $env:KWOK_UPSTREAM_PORT = "$up"
  Write-Host ('UPSTREAM=' + $up)
} else {
  Write-Host 'UPSTREAM_NOT_FOUND'
}
Write-Host ('CANDIDATES=' + ($ports -join ','))
if (Test-Path $PidFile) {
  $old = Get-Content $PidFile -ErrorAction SilentlyContinue
  if ($old) {
    $proc = Get-Process -Id ([int]$old) -ErrorAction SilentlyContinue
    if ($proc) { Write-Host ('ALREADY_RUNNING pid=' + $old); exit 0 }
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
$ruleName = 'Kwok Mobile LAN Bridge 38481'
if (-not (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
  try {
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile Private -ErrorAction Stop | Out-Null
    Write-Host 'FIREWALL_RULE_CREATED'
  } catch { Write-Host ('FIREWALL_RULE_SKIP=' + $_.Exception.Message) }
} else { Write-Host 'FIREWALL_RULE_EXISTS' }
$node = (Get-Command node -ErrorAction Stop).Source
$proc = Start-Process -FilePath $node -ArgumentList $Forwarder -WorkingDirectory $Root -WindowStyle Hidden -PassThru
$proc.Id | Set-Content -Encoding ASCII $PidFile
Start-Sleep -Seconds 1
if ($proc.HasExited) { Write-Host ('START_FAILED exit=' + $proc.ExitCode); exit 1 }
Write-Host ('STARTED pid=' + $proc.Id)
