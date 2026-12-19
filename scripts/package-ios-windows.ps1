$ErrorActionPreference = 'Stop'
$b = "$env:USERPROFILE\Tools\WindowsIPABuilder"
$ipaIn = Join-Path $b 'ipa-out-0.1.6\DeepSeek Harness.ipa'
$ipaOut = Join-Path $b 'ipa-out-0.1.6\DeepSeek-Harness-1.0.ipa'
$work = Join-Path $b 'ipa-0.1.6-work'
$fe = Join-Path $b 'ios-sync-0.1.6\ios\Frontend'
$plistSrc = Join-Path $b 'Info-1.0.plist'   # copy of ios/Info.plist (name DeepSeek Harness, 1.0 build 1)
$ldid = Join-Path $b 'tools\ldid.exe'
$in = Get-Item -LiteralPath $ipaIn
Write-Host ('RAW_IPA=' + $in.Length + ' ' + $in.LastWriteTime.ToString('s'))
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force -Path $work | Out-Null
Copy-Item -LiteralPath $ipaIn (Join-Path $work 'app.zip')
Expand-Archive -LiteralPath (Join-Path $work 'app.zip') -DestinationPath $work -Force
$app = Join-Path $work 'Payload\KwokMobile.app'
$exe = Join-Path $app 'KwokMobile'
if (Test-Path (Join-Path $app 'Frontend')) { Remove-Item -Recurse -Force (Join-Path $app 'Frontend') }
Copy-Item -Recurse $fe (Join-Path $app 'Frontend')
Copy-Item -LiteralPath $plistSrc -Destination (Join-Path $app 'Info.plist') -Force
Write-Host ('FRONTEND_FILES=' + (Get-ChildItem (Join-Path $app 'Frontend') -Recurse -File | Measure-Object).Count)
$bytes = [IO.File]::ReadAllBytes($exe)
$ascii = [Text.Encoding]::ASCII.GetString($bytes)
Write-Host ('BIN_HAS_DSHAPP=' + $ascii.Contains('dshapp'))
Write-Host ('BIN_HAS_KWOK_PAIR=' + $ascii.Contains('kwokOpenPairing'))
Write-Host ('BIN_HAS_HTTPS_LITERAL=' + $ascii.Contains('https://'))
Write-Host ('BIN_HAS_LANROUTES_KEY=' + $ascii.Contains('kwok.lan.page'))
Write-Host ('BIN_HAS_HARDCODED_IP=' + $ascii.Contains('192.168.0.10'))
Write-Host ('BIN_HAS_CONNECT_BUTTON=' + ([Text.Encoding]::UTF8.GetString($bytes)).Contains([char]0x8FDE + [string][char]0x63A5 + [char]0x7535 + [char]0x8111))
& $ldid -S $exe
if ($LASTEXITCODE -ne 0) { throw 'ldid failed' }
$tmpZip = Join-Path $work 'repack.zip'
if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force }
Push-Location $work
tar -a -cf $tmpZip Payload
Pop-Location
Copy-Item -LiteralPath $tmpZip -Destination $ipaOut -Force
Write-Host ('IPA=' + $ipaOut)
Write-Host ('IPA_SIZE=' + (Get-Item -LiteralPath $ipaOut).Length)
Write-Host ('SHA256=' + (Get-FileHash -LiteralPath $ipaOut -Algorithm SHA256).Hash.ToLower())
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [IO.Compression.ZipFile]::OpenRead($ipaOut)
Write-Host ('ENTRIES=' + $z.Entries.Count + ' FRONTEND_ENTRIES=' + @($z.Entries | Where-Object { $_.FullName -match 'Frontend/' }).Count)
$info = $z.Entries | Where-Object { $_.FullName -eq 'Payload/KwokMobile.app/Info.plist' }
$sr = New-Object IO.StreamReader($info.Open()); $t = $sr.ReadToEnd(); $sr.Close()
Write-Host ('PLIST_016=' + $t.Contains('<string>1.0</string>') + ' PLIST_015=' + $t.Contains('<string>0.1.5</string>'))
$z.Dispose()
$old = Join-Path $b 'ipa-out\Kwok-Mobile-0.1.5.ipa'
Write-Host ('OLD_015_SIZE=' + (Get-Item $old).Length + ' mtime=' + (Get-Item $old).LastWriteTime.ToString('s') + ' sha=' + (Get-FileHash $old -Algorithm SHA256).Hash.ToLower())
