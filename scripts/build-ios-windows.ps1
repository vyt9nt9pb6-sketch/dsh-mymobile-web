$ErrorActionPreference = 'Continue'
$buildStart = Get-Date
$B = "$env:USERPROFILE\Tools\WindowsIPABuilder"
$swiftBin = "$env:USERPROFILE\AppData\Local\Programs\Swift\Toolchains\6.4.4+Asserts\usr\bin"
$tcBin = "$env:USERPROFILE\Tools\theos-windows-toolchain\toolchain\windows\iphone\bin"
$stock = Join-Path $swiftBin 'ld64.lld.exe'
$bak = Join-Path $swiftBin 'ld64.lld.exe.bak-before-theos'
if (-not (Test-Path $bak)) { throw 'backup missing' }
if ((Get-Item $bak).Length -ne 75515904) { throw 'backup size unexpected' }
function Restore-StockLd64 {
  Copy-Item $bak $stock -Force
  $sz = (Get-Item $stock).Length
  Write-Host ('RESTORED_SIZE=' + $sz)
}

$zip = Join-Path $B 'ios-sync-0.1.6.zip'
Write-Host ('ZIP_SHA256=' + (Get-FileHash -Algorithm SHA256 $zip).Hash)
$stage = Join-Path $B 'ios-sync-0.1.6'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Expand-Archive -Path $zip -DestinationPath $stage -Force

$srcRoot = Join-Path $B 'KwokMobile-ios\KwokMobile-ios\KwokMobile'
$srcBackup = Join-Path $B ('KwokMobile-src-backup-before-0.1.6-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
Copy-Item $srcRoot $srcBackup -Recurse -Force
Write-Host ('SRC_BACKUP=' + $srcBackup)

$iosKwok = Join-Path $stage 'ios\KwokMobile'
Get-ChildItem $iosKwok -Recurse -Filter *.swift | ForEach-Object {
  $rel = $_.FullName.Substring($iosKwok.Length).TrimStart('\')
  $dest = Join-Path $srcRoot $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item $_.FullName $dest -Force
}
$feSrc = Join-Path $stage 'ios\Frontend'
$feDest = Join-Path $srcRoot 'Frontend'
if (Test-Path $feDest) { Remove-Item $feDest -Recurse -Force }
Copy-Item $feSrc $feDest -Recurse -Force
Write-Host ('FRONTEND_FILES=' + (Get-ChildItem $feDest -Recurse -File | Measure-Object).Count)
Write-Host ('HAS_LANROUTES=' + (Test-Path (Join-Path $srcRoot 'Network\LanRoutes.swift')))
Write-Host ('HARDCODED_IP=' + [bool](Get-ChildItem $srcRoot -Recurse -Filter *.swift | Select-String -Pattern '192\.168\.1\.4' -Quiet))
Write-Host ('SWIFT_COUNT=' + (Get-ChildItem $srcRoot -Recurse -Filter *.swift | Measure-Object).Count)

Copy-Item (Join-Path $tcBin 'ld64.lld.exe') $stock -Force
Copy-Item (Join-Path $tcBin 'ld64.lld.real.exe') (Join-Path $swiftBin 'ld64.lld.real.exe') -Force
$out = Join-Path $B 'ipa-out-0.1.6'
New-Item -ItemType Directory -Force -Path $out | Out-Null
try {
  $runtime = "$env:USERPROFILE\AppData\Local\Programs\Swift\Runtimes\6.4.4\usr\bin"
  $tools = Join-Path $B 'tools'
  $env:PATH = $tcBin + ';' + $runtime + ';' + $swiftBin + ';' + $tools + ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
  $clang = Join-Path $tcBin 'clang.exe'
  & (Join-Path $B 'ipabuilder-cli.exe') build --source $srcRoot --name 'DeepSeek Harness' --bundle-id 'world.kwok.mobile' --version '1.0' --min-ios '16.5' --framework Security --framework PhotosUI --framework UniformTypeIdentifiers --framework WebKit --clang $clang --output $out 2>&1 | ForEach-Object { Write-Host $_ }
  $global:buildExit = $LASTEXITCODE
  Write-Host ('BUILD_EXIT=' + $global:buildExit)
} finally {
  Restore-StockLd64
  Restore-StockLd64
}
Get-ChildItem $out | ForEach-Object { Write-Host ('OUT ' + $_.Name + ' ' + $_.Length + ' ' + $_.LastWriteTime.ToString('s')) }
Write-Host ('LD64_FINAL=' + (Get-Item $stock).Length)
