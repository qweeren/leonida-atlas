# Needs recording

Things the game decides at runtime (native code or values not in the dump), so they can't be
read from the files. Record them in one session with the VODKA diag build (F8 pass recorder,
see `scripts/vodka-run*.ps1`), then build from the recording. Everything else stays sourced
from the game files.

| # | Feature | What the files give | What's missing | What to record |
|---|---------|---------------------|----------------|----------------|
| 1 | Map cursor movement | `map_cursor` prefab: crosshair `MAP_CROSSHAIR_TEXTURE`, 256 units on a 3840×2160 canvas (viewbox stretch default UNIFORM), shown in 2D when no blip is hovered. `uiMapCursorBehavior` (exe 0xdf6fdf71): starts at 1920,1080; BoundsLeft/Right 0.2/0.7 (data), Top/Bottom 0.25/0.75 (exe defaults); PanSpeed 0.7. | How the cursor moves inside the bounds and pans the map; any easing or snapping to blips. No animation fields exist. | Stick moves from the centre to each edge and past it; slow pass over a blip. Want ScreenPositionX/Y per frame plus the map camera. |
| 2 | Hover cursor (2D) | Cursor type `kHandFinger` / `kHandFingerDimmed`. | The hand texture (not found in the UI texture pack by any style). | One frame with the hand over a blip, to get the texture draw and its size. |
| 3 | Distance tag ("1.16 mi" under the hovered blip) | None in the UI prefabs (`GPS_DISTANCE` is a minimap style). | Font, size, colour, position, units rule (mi/ft/km). | Hover a near blip and a far one, in miles and in metric. |
| 4 | Blip scale ramp | Blip style component `3b62c448`: e.g. stores 0.7→1.0 between 20 and 85. Base scale `bc99cbff` (0.9 for stores) is applied. | What drives the ramp (zoom %? distance?) and which of the five per-map override slots in `bc99cbff` is the pause map. | One blip at several zoom levels (min, 20%, 50%, 85%, max), in 2D and 3D. Want the blip quad size per frame. |
| 5 | Map label dim variant | Each label category has two styles: bright (`78807d00`, used) and dimmed grey (`250eb718`). | When the game uses the dim one (outside the hovered county? 3D? not discovered?). | Pan across a county border with labels in view; 2D and 3D. |
| 6 | Map label case and alignment | Text style field `551c3ae3` = 2 on all labels (0 on left-aligned menu text): probably alignment. | Whether label text is uppercased; the stroke's exact width rule. | A close frame of a county and a district label. |
| 7 | Label/icon screen scale | Blip size = screen height / BlipSizeRatioHD 40 × Size/64 × style scale; label PointSize in 2160-high units. Both are my reading of the data. | Confirmation of both rules and when BlipSizeRatio 64 (non-HD) applies. | Any frame with blips and labels at a known output resolution. |
| 8 | Hover card fade | `hud/animations/fade_in` / `fade_out` named in the screen. | Which animation file, its timing and curve. | Hover on and off a blip. |
| 9 | Dot (pip) size | Pip sprite `blip_store_pip` Size 64, no scale of its own in table a89be9b0; drawn at the blip size. | In the reference screenshots the dots look about half that, so some scale applies (the ramp? a pip-only scale?). | Zoomed-out frame with dots and one icon blip. |
| 10 | Label overlap and fade | Per-label zoom band (11f6827d), now applied. | How the game fades labels at band edges and hides overlapping ones (the app's fade and overlap test are its own). | Slow zoom out across a band edge where labels collide. |
| 11 | Hovered area outline | Region polygons from game shapes (`map_regions_20_counties` .. `map_regions_90_subneighborhoods`); in the reference the outline follows the hovered neighbourhood (`map_regions_50_neighborhoods`, Ocean Beach). | Line colour, width, fade, and which region level is outlined at each zoom. Not in the UI files, the style sheet, the minimap config or the shader cache; the map view has an unnamed colour field (`65d36f2a`) that may be it. | Hover across several areas at three zoom levels (state view, city view, street view), 2D and 3D. |


## Resolved from the F6 captures (work/vodka/capture-ui, 9 captures x 3 frames, 1080p output, map drawn at 3840x2160)

- **Game resolution**: the game outputs 1920x1080 and draws the map with its labels and blips into a 3840x2160 target, so the 2160-line UI units apply directly.
- **Zoom scale (7, 10)**: m/px measured between labels in 4 captures (5.70, 3.67, 1.92, 1.55 at 1080) against the label bands shown: the bands read as `0.21 / (m per px)`. All captured scales are 1.55 x 1.243^n, so the game zooms in steps of x1.243 (`src/engine/gameZoom.ts`). The blip dot/icon bands agree.
- **Area outline (11)**: 3 px white core with a 7 px glow each side (alpha 0.37 -> 0.09 linear, then nothing), at 2160 lines. Level follows the label bands: counties (0.01-0.045), cities/towns `map_regions_40` (-0.1), neighbourhoods `map_regions_50` (0.1-0.2), none closer. The hovered area's label is drawn 1.1x (others at their point size).
- **Label case (6)**: county and state names are drawn in capitals; city, district and smaller as written. No style field differs, the fonts have lowercase, so this comes from the label element.
- **Dot size (9)**: 20 px of the pip's 46 at 2160 lines for every style: the pip at half the unscaled blip size.
- **Badge (7)**: blips with a badge use `blip_location_bg_tail` (Size 128, so 2x the blip size; pin tail), not `blip_location_bg`. Body 45 px wide at 2160 for stores (scale 0.9), as the formula gives.
- **Still open**: 1 (cursor motion), 2, 3, 4 (the ramp: icon size didn't change between the captured zooms), 5, 8, and the dot->icon and outline fades (a capture is 3 frames; transitions need longer runs).
