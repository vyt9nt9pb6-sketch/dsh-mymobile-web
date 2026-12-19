$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Plugin = "$env:USERPROFILE\Documents\deepseek-harness\default-workspace\kwok-mobile-host"
$DataDir = "$env:USERPROFILE\Documents\deepseek-harness\kwok-mobile-host-data"
$PairFile = Join-Path $Root 'PAIRING.txt'
$LanPort = 38481
$lan = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
  $_.InterfaceAlias -match 'WLAN|Wi-Fi|Ethernet' -and $_.IPAddress -notmatch '^127\.' -and $_.IPAddress -notmatch '^169\.' -and $_.IPAddress -notmatch '^198\.18\.'
} | Select-Object -First 1).IPAddress
if (-not $lan) { throw 'No LAN IPv4 found' }
$lanUrl = 'http://{0}:{1}' -f $lan, $LanPort
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:KWOK_MOBILE_DATA = $DataDir
$env:KWOK_MOBILE_LAN_URLS = $lanUrl
$env:KWOK_MOBILE_PAIRING_FILE = $PairFile
$env:KWOK_MOBILE_QUIET = '1'
$env:KWOK_MOBILE_PAIR_TTL_MS = '1800000'
Push-Location $Plugin
try { node .\src\gen-pair.mjs | Out-Host } finally { Pop-Location }
Write-Host ('PAIRING_FILE=' + $PairFile)
Write-Host ('LAN_URL=' + $lanUrl)
Write-Host 'CODE_WRITTEN_TO_FILE_ONLY=1'
