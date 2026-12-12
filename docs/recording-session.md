# Recording session: pause-map UI

Started by `scripts/vodka-run3-capture-ui.ps1`. Each **F6** saves 3 frames in a row (picture,
draw list and render targets) to `work/vodka/capture-ui`. The game freezes for a few
seconds while it saves; wait for it to move again. Do the shots in this order, as I match
them by order. If a shot goes wrong, just do it again and say which number repeated.

Disk: C: has about 21 GB free. Keep to the list; tell me if you add shots.

Set up once: 1080p or 4K output (tell me which), daytime, pause map open on the Map tab.

| Shot | Setup | Press F6 when | Covers (needs-recording #) |
|------|-------|---------------|----------------------------|
| 1 | 2D, medium zoom (city view), cursor on empty ground, not moving | still | cursor crosshair size (1), label/icon scale (7) |
| 2 | Same, hold the stick to move the cursor towards the right edge | cursor moving, before it reaches the edge | cursor motion (1) |
| 3 | Keep holding until the map starts panning | map panning | cursor bounds and pan (1) |
| 4 | 2D, move the cursor slowly onto a store blip | just as it reaches the blip | hover snap (1), hover cursor (2) |
| 5 | Same blip, hovered and still, card shown | still | hand cursor (2), distance tag (3) |
| 6 | Move off the blip | right after leaving it | card fade-out (8) |
| 7 | Move back onto it | right after landing on it | card fade-in (8) |
| 8 | Hover a blip far away (several miles) | still | distance tag units (3) |
| 9 | 2D, cursor over an area with an outline showing, street-level zoom | still | area outline (11) |
| 10 | Same spot, city zoom | still | outline level per zoom (11) |
| 11 | Same spot, fully zoomed out | still | outline level per zoom (11), labels (5, 6) |
| 12 | Move the cursor across an area border | outline changing | outline fade (11) |
| 13 | Zoom: fully out, with store blips in view | still | dot size (9), scale ramp (4) |
| 14 | Zoom in a step at a time; F6 at about 1/4, 1/2, 3/4 and fully in (4 presses) | each step | scale ramp (4), label fade/overlap (10) |
| 15 | Close-up of a county label and a district label (zoom where both show) | still | label case, stroke, dim variant (5, 6) |
| 16 | Switch to 3D, same place as shot 1 | still | 3D cursor (1), dim labels in 3D (5) |
| 17 | 3D, hover a blip | still | 3D hover, distance tag (3) |
| 18 | 3D, cursor over an area with an outline | still | outline in 3D (11) |
| 19 | Change the distance units setting (miles ↔ km), hover the shot-8 blip again | still | distance units (3) |

When done, quit the game and close the launcher, then tell me.
