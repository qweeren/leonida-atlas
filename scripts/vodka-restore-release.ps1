# Point the VODKA launcher back at the release vodka.exe.
$cfgPath = Join-Path $env:APPDATA 'app.skuza.vodka\launcher-config.json'
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$cfg.paths.larpExe = 'C:\Code\vodka-win64\vodka.exe'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 20), $utf8)
Write-Host 'Launcher back on vodka.exe'
