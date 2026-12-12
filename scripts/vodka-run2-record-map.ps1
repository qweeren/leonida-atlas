# Run 2: record the constants the game feeds the pause-map shaders.
# Uses a diagnostics build of VODKA (pass recorder), copied beside the release
# runtimes as vodka-diag.exe. The launcher stays pointed at it afterwards;
# run vodka-restore-release.ps1 to go back to vodka.exe.
# F8 only records when the launcher was started from this script (it sets the
# LARP_RECORD variables); a launcher opened normally still runs the diag build.
#
# In game: open the pause map, zoom in until 3D buildings show, press F8,
# pan around slowly for ~3 seconds, press F8 again. Then switch to 2D, F8,
# ~2 seconds, F8. Quit the game and close the launcher.
$ErrorActionPreference = 'Stop'
$diag = 'C:\Code\vodka\target-diag\x86_64-pc-windows-msvc\release\vodka.exe'
$rt = 'C:\Code\vodka-win64'
$cfgPath = Join-Path $env:APPDATA 'app.skuza.vodka\launcher-config.json'
$out = 'C:\Code\leonida-atlas\work\vodka\record'

Copy-Item $diag (Join-Path $rt 'vodka-diag.exe') -Force
New-Item -ItemType Directory -Force $out | Out-Null

$orig = Get-Content $cfgPath -Raw
$cfg = $orig | ConvertFrom-Json
if ($cfg.paths.larpExe -notlike '*vodka-diag.exe') { Copy-Item $cfgPath "$cfgPath.bak" -Force }
$cfg.paths.larpExe = Join-Path $rt 'vodka-diag.exe'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 20), $utf8)

# MinimapDraw, MinimapWaterDraw, OutlinesRender, TransformMap, GPSDraw PS+VS (constants only).
$env:LARP_RECORD = 'af0cbb33fc5c402f:c,61d47169dce53a3b:c,a81ef4e3589ae3fa:c,1e61dc123e93a748:c,397fd4dd64d91b3d:c,b4b8aed4cb025496:c'
$env:LARP_RECORD_FIRST = '64'
$env:LARP_RECORD_CONSTANTS = '2048'  # constant ranges kept per frame
$env:LARP_CAPTURE = $out
$env:LARP_LOG_FILE = Join-Path $out 'vodka.log'

Start-Process (Join-Path $rt 'vodka-launcher.exe')
Write-Host "Launcher on vodka-diag.exe. Recordings go to $out"

