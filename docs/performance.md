# Map performance: measurements and bounds

Measured 2026-12-12 on Ryzen 5 7500F, RTX 5060 (ANGLE D3D11), Chrome 158, 1920x1080 window, 240 Hz
display. Production build served locally by `scripts/bench/serve.mjs` (uncompressed). All numbers are
ms from navigation start unless noted. Raw results: `work/bench/final-*.json` (not committed).

## Frame rate (20 s scripted camera path: zoom in, pan, rotate, zoom out; 3 runs)

| | before | after |
|---|---|---|
| average FPS (warm pass) | 204 | 239.1 |
| 1% low FPS | 77 | 232.6 |
| frames missing vsync per pass (~4 780 frames) | ~560-620 | 5-12 |
| worst frame | 46 ms | 29-46 ms |

The roof for presented frames is the display refresh: `requestAnimationFrame` cannot run faster than
240 Hz here. The app averages 239.1 FPS, so it is at that roof on average. A handful of frames per
pass still miss vsync (worst ~45 ms, while sectors stream in on zoom-in).

## Load time: app vs floor reference

`scripts/bench/null.html` is the floor reference. It does only work that any page showing the
starting view must do, each step at the earliest moment and in parallel:
- create the WebGL2 context,
- download every file the view needs and parse the JSON,
- upload all geometry with the map's vertex layout,
- compile and link the map's own GLSL (captured from the app),
- read each program's uniform locations (GLSL ES 3.0 can't fix them in the shader, so setting any
  uniform needs this round trip),
- draw once and present.

It has no app code, React or three.js, so its time is a lower bound for the app. Marks are set at
the start of the frame after the one that drew the state, in both pages. Before each navigation a
fresh-profile browser is left idle for 2 s, as a visitor's browser would be.

### Non-cached (fresh profile every run, server sends `no-store`), 15 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| first frame | 254 ± 5 (247) | 239 ± 29 (189) | +14 [-1, 29] |
| view complete | 308 ± 6 (300) | 239 ± 29 (189) | +69 [54, 84] |

Original app: first frame 1114, view complete 1679.

### Cached repeat visit (same profile; HTTP and GPU shader caches warm), 10 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| first frame | 201 ± 14 (182) | 184 ± 25 (158) | +17 [0, 34] |
| view complete | 263 ± 25 (239) | 184 ± 25 (158) | +79 [59, 100] |

### What this proves and what it doesn't

- **Floor (proven):** no page can show this view, with this data and these shaders on this machine,
  faster than ~239 ms average non-cached and ~184 ms cached.
- **First frame:** the app's first frame (terrain and water, all programs ready) is within
  measurement noise of the floor in both cases. The 95% CIs reach 0 (cold) or touch it (cached).
- **Complete view:** not at the floor. The app finishes the full view (buildings, the view's
  sectors, road graph) about 70-80 ms after the floor, a clear gap.
- **Known parts of that gap:**
  - The app's ~800 KB bundle runs from ~55-80 ms; the floor issues GPU work at ~15 ms, ahead of
    Chrome's tab-UI raster.
  - The app's frame that first draws every mesh renders the map for real (three.js sets up a
    vertex array and uniforms per mesh), where the floor's draws are minimal.

## How the load got here

- **Boot script** (`index.html`, ahead of the bundle):
  - creates the WebGL2 context at its final size and enables three.js's extensions;
  - reads the state three.js asks for once, so no setup call waits on the GPU process;
  - fetches data with `fetch()` and geometry through a worker (preloads kept the tab "loading",
    and a busy main thread stalled their bodies);
  - loads web fonts after `onload`.
- **Bundle start** (`src/main.tsx`, before React renders):
  - requests the starting view's sectors;
  - builds the renderer and G-buffer;
  - issues every map program's compile and reads their uniforms in one batch.
- **Engine:**
  - uploads each file's geometry as it arrives;
  - never polls compile status;
  - turns three.js shader error checks off in production;
  - loads only in-view sectors until the view is complete.
- **UI:** the HUD and overlays render once the starting view is drawn (or after 1.5 s); drawing them
  first queued their raster ahead of the map on the GPU process.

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
