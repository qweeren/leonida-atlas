# Run 3: whole-frame captures (F6) of the pause-map UI, for docs/needs-recording.md.
# Each F6 saves the presented picture at full size, the frame's draw list
# (frame-<n>-ops.txt: every draw with its program, so the UI programs can be
# named) and every render target the frame writes. The game stalls for a few
# seconds while a capture saves; wait until it moves again before the next shot.
# Follow docs/recording-session.md shot by shot. Uses the diag build that
# vodka-run2-record-map.ps1 set up (the launcher still points at vodka-diag.exe).
$ErrorActionPreference = 'Stop'
$rt = 'C:\Code\vodka-win64'
$out = 'C:\Code\leonida-atlas\work\vodka\capture-ui'
New-Item -ItemType Directory -Force $out | Out-Null

$env:LARP_CAPTURE = $out
$env:LARP_CAPTURE_FULLRES = '1'
$env:LARP_CAPTURE_FRAMES = '3'   # each F6 keeps 3 frames in a row (motion between them)
$env:LARP_LOG_FILE = Join-Path $out 'vodka.log'

Start-Process (Join-Path $rt 'vodka-launcher.exe')
Write-Host "Launcher started. F6 captures go to $out"
