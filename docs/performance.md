# Map performance: measurements and bounds

Measured 2026-12-12 on Ryzen 5 7500F, RTX 5060 (ANGLE D3D11), Chrome 158, 1920x1080 window, 240 Hz
display. Production build served locally by `scripts/bench/serve.mjs` (uncompressed). All numbers are
ms from navigation start unless noted. Raw results: `work/bench/final-*.json` (not committed).

## Frame rate (20 s scripted camera path: zoom in, pan, rotate, zoom out; 3 runs)

| | before | after |
|---|---|---|
| average FPS (warm pass) | 204 | 239.2 |
| 1% low FPS | 77 | 232.6 |
| frames missing vsync per pass (~4 780 frames) | ~560-620 | 4 warm, ~11 cold |
| worst frame | 46 ms | 33-38 ms |

The roof for presented frames is the display refresh: `requestAnimationFrame` cannot run faster than
240 Hz here. The app averages 239.2 FPS, so it is at that roof on average; a few frames per pass
still miss vsync while sectors stream in on zoom-in.

Headroom with vsync off (`--uncapped`, GPU timer queries):

| | one two-output G-buffer pass | two single-output passes (current) |
|---|---|---|
| GPU per frame, mean / p99 | 0.72 / 1.54 ms | 1.15 / 1.64 ms |
| average FPS uncapped | ~1315 | ~859 |
| 1% low uncapped | ~400 | ~66 |

The second pass costs ~0.4 ms of GPU per frame, 10% of a 240 Hz frame. Uncapped, the app is then
GPU-bound, and Chrome's command buffer makes ~1% of frames wait ~14 ms for the GPU; that is why the
uncapped 1% low drops. With vsync on, the GPU is busy ~27% of each frame and that wait does not
occur: missed refreshes went down, not up.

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

It has no app code, React or three.js, so its time is a lower bound for the app.

Marks, the same definition in both pages:
- first frame / ready / view complete: set at the start of the frame after the one that drew that
  state. This says the frame was *issued*; the GPU may still be working on it.
- GPU done: a fence after the view-complete frame has signaled (polled without blocking), so the GPU
  has executed that frame and everything before it, draw-time shader compiles and uploads included.
  This is the stricter number.

Before each navigation a fresh-profile browser is left idle for 2 s, as a visitor's browser would be.

### Non-cached (fresh profile every run, server sends `no-store`), 15 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| first frame | 259 ± 12 (247) | 240 ± 22 (189) | +19 [6, 32] |
| view complete | 259 ± 12 (247) | 243 ± 23 (189) | +16 [4, 29] |
| GPU done | 291 ± 14 (277) | 277 ± 19 (229) | +14 [2, 26] |

Original app: first frame 1114, view complete 1679.

### Cached repeat visit (same profile; HTTP and GPU shader caches warm), 10 runs each

| mark | app mean ± sd (min) | floor mean ± sd (min) | app - floor, 95% bootstrap CI |
|---|---|---|---|
| view complete | 193 ± 13 (170) | 171 ± 27 (144) | +22 [3, 38] |
| GPU done | 231 ± 13 (209) | 212 ± 28 (182) | +19 [0, 36] |

### What this proves and what it doesn't

- **Floor (proven):** no page can show this view, with this data and these shaders on this machine,
  faster than ~277 ms (GPU done) non-cached and ~212 ms cached.
- **App:** 14 ms above that floor non-cached and 19 ms cached, by GPU done. The cached CI reaches 0;
  the non-cached one stops 2 ms short of it, so a small gap is still measurable there.
- **What the remaining ~15-20 ms is:** the app's ~800 KB bundle has to download and run before it
  can issue its GPU work (from ~55-80 ms; the floor issues at ~15 ms), and the app's frame renders
  the map for real (three.js per-mesh setup, two G-buffer passes, the outline pass), where the
  floor's draws are minimal. Neither can be removed without removing the app.

### Findings along the way

- **Draw-time shader compiles (ANGLE D3D11).** ANGLE links each program for a single output and
  compiles a second pixel shader the first time it draws into a multi-output target. That compile
  runs on the GPU process's main thread, ~20 ms per program; with the old two-output G-buffer it put
  ~88 ms on every cold load. Compiling earlier doesn't help: that thread is saturated by Chrome's own
  tab raster until ~220 ms. The G-buffer is now two single-output targets drawn in two passes (a
  `META_PASS` shader variant per material), so all compiles run on ANGLE's worker threads.
  `scripts/bench/pixeldiff.mjs`: the old and new builds differ by at most 2 levels out of 255
  (19% of pixels by 1, 0.1% by 2, spread evenly: float rounding in the recompiled shaders); each
  build differs from itself by ≤1 level (animated water).
- **Frame marks are optimistic.** A mark at the next frame says the frame was issued; the floor's
  GPU work landed after its mark. Hence the GPU-done mark in both pages.
- **UI raster competes with the map.** The HUD/overlays' first raster is ~180 ms on the GPU
  process's main thread, cold. They mount after the map's GPU work is done.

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
  - issues every map program's compile (both passes) and reads their uniforms in one batch.
- **Engine:**
  - uploads each file's geometry as it arrives;
  - never polls compile status;
  - turns three.js shader error checks off in production;
  - loads only in-view sectors until the view is complete;
  - queues `ready` in the frame that first draws the complete view.
- **UI:** the HUD and overlays mount once the GPU has finished the starting view (or after 1.5 s).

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
node scripts/bench/bench.mjs --runs 2 --uncapped # headroom with vsync off
node scripts/bench/pixeldiff.mjs URL_OLD URL_NEW 3   # image comparison of two builds
```
