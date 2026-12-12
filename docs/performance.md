# Map performance: measurements and bounds

Measured 2026-12-12 on Ryzen 5 7500F, RTX 5060 (ANGLE D3D11), Chrome 158, 1920x1080 window, 240 Hz
display. Production build served locally by `scripts/bench/serve.mjs` (uncompressed). All numbers are
ms from navigation start unless noted. Raw results: `work/bench/final-*.json` (not committed).

## Frame rate (20 s scripted camera path: zoom in, pan, rotate, zoom out; 3 runs)

| | before | after |
|---|---|---|
| average FPS (warm pass) | 204 | 239.1 |
| 1% low FPS | 77 | 232.6 |
| frames missing vsync per pass (~4 780 frames) | ~560-620 | 6-12 |
| worst frame | 46 ms | 36-46 ms |

The roof for presented frames is the display refresh: `requestAnimationFrame` cannot run faster than
240 Hz here. The app averages 239.1 FPS, so it is at that roof. A handful of frames per pass still
miss vsync (worst ~40 ms, while sectors stream in on zoom-in): the average is at the roof, not every
single frame.

## Load time: app vs floor reference

`scripts/bench/null.html` is the floor reference. It does only work that any page showing the
starting view must do, each step at the earliest moment and in parallel:
- create the WebGL2 context,
- download every file the view needs,
- parse the JSON,
- upload all geometry with the map's vertex layout,
- compile and link the map's own GLSL (captured from the app),
- draw once and present.

It has no app code, React or three.js, so its time is a lower bound for the app. The app's marks
(`atlas:first-frame`, `atlas:ready`, `atlas:view-complete`) are set at the start of the frame after
the one that drew that state. The null page's marks use the same definition.

Before each navigation the browser is opened on a fresh profile and left idle for 2 s, as a
visitor's browser would be.

### Non-cached (fresh profile every run, server sends `no-store`), 15 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| first frame | 331 ± 48 (268) | 180 ± 35 (133) | +151 [124, 181] |
| view complete | 397 ± 56 (319) | 180 ± 35 (133) | +218 [187, 251] |

Before this work: first frame 1114, view complete 1679 (7 runs, same harness minus the 2 s settle).

### Cached repeat visit (same profile; HTTP and GPU shader caches warm), 10 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| first frame | 220 ± 14 (199) | 177 ± 23 (142) | +43 [25, 58] |
| view complete | 278 ± 13 (256) | 177 ± 23 (142) | +101 [84, 116] |

### What this proves and what it doesn't

- **Proven:** no page can show this view, with this data and these shaders on this machine, faster
  than the floor (~180 ms average non-cached, ~177 ms cached). That is the bound.
- **Not proven:** the app is not at that bound. Its gap is statistically clear (the CIs exclude 0):
  about 220 ms non-cached and about 100 ms cached.
- **Known parts of the remaining gap:**
  - The app's ~800 KB bundle must download and run before anything else (~45-75 ms). The floor has
    no code.
  - Its GL work starts after Chrome's own tab-UI raster that follows navigation, which holds the GPU
    process's main thread until ~215 ms. The floor issues its commands at ~20 ms, ahead of it.
  - three.js uploads the 65 MB of overview and buildings geometry in the first render (~100 ms on
    the main thread). The floor uploads each file as it arrives.

## Reproduce

```
npm run build
node scripts/bench/serve.mjs 4174              # no-store
node scripts/bench/serve.mjs 4175 --cache      # cacheable, for --warm
node scripts/bench/bench.mjs --runs 1 --no-path --capture work/bench/null-plan.json
node scripts/bench/bench.mjs --runs 15 --no-path --out work/bench/app-cold.json
node scripts/bench/bench.mjs --null work/bench/null-plan.json --runs 15 --no-path --out work/bench/null-cold.json
node scripts/bench/bench.mjs --url http://localhost:4175/ --warm --runs 10 --no-path --out work/bench/app-warm.json
node scripts/bench/bench.mjs --url http://localhost:4175/ --null work/bench/null-plan.json --warm --runs 10 --no-path --out work/bench/null-warm.json
node scripts/bench/compare.mjs work/bench/app-cold.json work/bench/null-cold.json COLD
node scripts/bench/bench.mjs --runs 3            # FPS along the camera path (vsync on)
```
