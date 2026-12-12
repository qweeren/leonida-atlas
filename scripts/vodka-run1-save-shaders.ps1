# Run 1: dump every shader container the game creates, so the map shaders'
# VODKA hashes can be found (they are blake3 of the container, not in any file).
# Usage: run this, press Play in the launcher, then in game:
#   open the pause map, zoom in until 3D buildings show, toggle 2D/3D once,
#   wait ~10 s, then quit the game.
$out = 'C:\Code\leonida-atlas\work\vodka\shaders'
New-Item -ItemType Directory -Force $out | Out-Null
$env:LARP_SHADER_SAVE = $out
Start-Process 'C:\Code\vodka-win64\vodka-launcher.exe'
Write-Host "Shaders will be saved to $out"
