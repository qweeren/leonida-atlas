// Map performance benchmark: launches Chrome over CDP against the production build and measures
//   load:  navigation start -> first terrain frame, ready, initial sectors settled
//   frame: CPU and GPU time per frame along a fixed camera path, plus presented FPS.
// Usage: node scripts/bench/bench.mjs [--url http://localhost:4173/] [--runs 5] [--uncapped] [--path] [--null]
//   --uncapped  Chrome without vsync/frame-rate limit, so FPS is what the pipeline can sustain.
//   --null      load scripts/bench/null.html instead: the floor/ceiling reference page.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const has = (k) => args.includes(k);
const BASE = opt('--url', 'http://localhost:4174/');
const URL_ = has('--null') ? new URL('bench/null.html', BASE).href : BASE;
const RUNS = +opt('--runs', '5');
const UNCAPPED = has('--uncapped');
const PATH = !has('--no-path');
const OUT = opt('--out', '');
const TRACE = has('--trace');
const TRACE_LOAD = has('--trace-load');
// --capture FILE: record the app's linked GLSL programs and the files its starting view needs (the
//   plan the null page replays). --null FILE: load /bench/null.html with that plan instead of the app.
// --warm: one browser profile; a priming visit, then RUNS measured repeat visits (HTTP cache and
//   GPU shader cache warm; serve with `serve.mjs PORT --cache`). Default is cold: a fresh profile
//   per run and a no-store server, so nothing is cached.
const CAPTURE = opt('--capture', '');
const NULL_PLAN = opt('--null', '');
const WARM = has('--warm');
const CHROME = opt('--chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const PORT = 9333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(profile = mkdtempSync(join(tmpdir(), 'atlas-bench-'))) {
  const flags = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--window-position=0,0',
    '--window-size=1920,1080',
    '--force-device-scale-factor=1',
    '--ignore-gpu-blocklist',
    'about:blank',
  ];
  if (UNCAPPED) flags.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
  const proc = spawn(CHROME, flags, { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return { proc, profile, ws: page.webSocketDebuggerUrl };
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  };
  const ready = new Promise((r) => (ws.onopen = r));
  return {
    ready,
    send: (method, params = {}) =>
      new Promise((res, rej) => {
        const i = ++id;
        pending.set(i, { res, rej });
        ws.send(JSON.stringify({ id: i, method, params }));
      }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

async function evaluate(c, expr, timeout = 120000) {
  const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
  return r.result.value;
}

// In-page: waits for the engine's performance marks, then flies a fixed camera path and samples frames.
const PAGE_PROBE = `(async () => {
  const waitMark = async (name, ms) => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const m = performance.getEntriesByName(name);
      if (m.length) return m[0].startTime;
      await new Promise(r => setTimeout(r, 5));
    }
    return null;
  };
  const firstFrame = await waitMark('atlas:first-frame', 120000);
  const ready = await waitMark('atlas:ready', 120000);
  const settled = await waitMark('atlas:sectors-settled', 120000);
  const viewComplete = await waitMark('atlas:view-complete', 120000);
  const gpuComplete = await waitMark('atlas:gpu-complete', 10000);
  const res = performance.getEntriesByType('resource').filter(r => r.name.includes('/data/'));
  const bytes = res.reduce((s, r) => s + (r.encodedBodySize || r.transferSize || 0), 0);
  const allMarks = (window.__glSlow || []).concat(performance.getEntriesByType('mark').map(m => m.name + '@' + Math.round(m.startTime)));
  return { allMarks, firstFrame, ready, viewComplete, gpuComplete, settled, dataRequests: res.length, dataBytes: bytes,
           longTasks: (window.__longTasks || []).filter(t => t.startTime < (settled || 1e9)).map(t => Math.round(t.duration)) };
})()`;

// After the view is complete: the programs the app linked and the files its starting view needed.
const PLAN_PROBE = `(() => {
  const e = window.__atlas;
  e.viewSectorsLoaded();
  const sectors = e.manifest.sectors.filter((s) => {
    e.benchBox.min.fromArray(s.bboxMin); e.benchBox.max.fromArray(s.bboxMax);
    return e.benchFrustum.intersectsBox(e.benchBox);
  }).map((s) => '/data/' + s.file);
  // Programs the starting view draws: the map layers and the outline post pass (not interiors,
  // which only show close in, nor the overlay basics, which draw nothing at start).
  const progs = window.__programs.filter((p) => /uPaletteRow|tColor/.test(p.fs || ''));
  const uniq = [...new Map(progs.map((p) => [p.vs + p.fs, p])).values()];
  return {
    gpu: ['/data/' + e.manifest.overview.file, ...(e.manifest.buildings ? ['/data/' + e.manifest.buildings.file] : []), ...sectors],
    data: ['/data/manifest.json', '/data/palettes.json', '/data/labels.json', '/data/map_label_styles.json', '/data/regions.json', '/data/pois.json', '/data/interiors_manifest.json'],
    raw: ['/data/roads.bin'],
    programs: uniq,
  };
})()`;

const PATH_PROBE = `(async () => {
  const e = window.__atlas;
  const sample = window.__atlasFrameSampler;
  const keys = [
    // t(s), x, z, distance, bearing
    [0, -900, -500, 14800, 0],
    [3, -900, -500, 2400, 0],
    [6, -2200, -1800, 1200, 0.6],
    [9, -3800, -400, 1600, 1.4],
    [12, -1200, 1800, 3000, 2.2],
    [15, 400, -2600, 9000, 3.0],
    [18, -2500, -1500, 42000, 3.6],
    [20, -900, -500, 14800, 6.283],
  ];
  const lerp = (a, b, t) => a + (b - a) * t;
  const at = (s) => {
    let i = 0; while (i < keys.length - 2 && keys[i + 1][0] <= s) i++;
    const a = keys[i], b = keys[i + 1];
    const t = Math.min(1, Math.max(0, (s - a[0]) / (b[0] - a[0])));
    const u = t * t * (3 - 2 * t);
    return [lerp(a[1], b[1], u), lerp(a[2], b[2], u), Math.exp(lerp(Math.log(a[3]), Math.log(b[3]), u)), lerp(a[4], b[4], u)];
  };
  const runPass = () => new Promise((done) => {
    const frames = [];
    sample.reset();
    const t0 = performance.now();
    let last = t0;
    const step = (now) => {
      const s = (now - t0) / 1000;
      if (s > 20) { done({ intervals: frames, ...sample.read() }); return; }
      const [x, z, d, b] = at(s);
      e.flyAnim = null;
      e.desiredTarget.set(x, 0, z); e.target.set(x, 0, z);
      e.desiredDistance = d; e.distance = d;
      e.desiredBearing = b; e.bearing = b;
      e.desiredPitch = e.pitch = e.computeAutoPitch(d);
      frames.push(now - last); last = now;
      requestAnimationFrame(step);
    };
    requestAnimationFrame((n) => { last = n; requestAnimationFrame(step); });
  });
  const cold = await runPass();
  const warm = await runPass();
  return { cold, warm };
})()`;

// Installed before any page script: long-task observer and a per-frame CPU/GPU sampler hooked onto
// the engine once it exists.
const GL_SYNC = has('--gl-sync') ? `
window.__glSlow = [];
(() => {
  const P = WebGL2RenderingContext.prototype;
  for (const k of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, k);
    if (typeof d.value !== 'function' || k === 'constructor') continue;
    const f = d.value;
    P[k] = function (...a) {
      const t = performance.now();
      const r = f.apply(this, a);
      const dt = performance.now() - t;
      if (dt > 2) window.__glSlow.push(k + '(' + (typeof a[0] === 'number' ? '0x' + a[0].toString(16) : '') + '):' + Math.round(t) + '+' + dt.toFixed(0));
      return r;
    };
  }
})();` : '';
// Program capture costs a synchronous round trip per shader, so it only runs with --capture.
const INIT_SCRIPT = GL_SYNC + `
window.__programs = [];
${CAPTURE ? '' : '/*'}(() => {
  const P = WebGL2RenderingContext.prototype, link = P.linkProgram;
  P.linkProgram = function (prog) {
    const sh = this.getAttachedShaders(prog) || [];
    const src = {};
    for (const s of sh) src[this.getShaderParameter(s, this.SHADER_TYPE) === this.VERTEX_SHADER ? 'vs' : 'fs'] = this.getShaderSource(s);
    window.__programs.push(src);
    return link.call(this, prog);
  };
})();${CAPTURE ? '' : '*/'}
window.__longTasks = [];
try { new PerformanceObserver(l => window.__longTasks.push(...l.getEntries())).observe({ type: 'longtask', buffered: true }); } catch {}
window.__atlasFrameSampler = (() => {
  let cpu = [], gpu = [], hooked = false, ext = null, gl = null, queries = [];
  const hook = () => {
    const e = window.__atlas;
    if (!e || hooked) return;
    hooked = true;
    gl = e.renderer.getContext();
    ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const orig = e.animate;
    e.animate = () => {
      let q = null;
      if (ext) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      const t = performance.now();
      orig();
      cpu.push(performance.now() - t);
      if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push(q); }
      for (let i = queries.length - 1; i >= 0; i--) {
        const qq = queries[i];
        if (gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE)) {
          if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(qq); queries.splice(i, 1);
        }
      }
    };
  };
  setInterval(hook, 10);
  return { reset() { cpu = []; gpu = []; }, read() { return { cpu, gpu, timer: !!ext }; } };
})();
`;

function stats(a) {
  if (!a || !a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const mean = a.reduce((x, y) => x + y, 0) / a.length;
  return { n: a.length, mean: +mean.toFixed(3), p50: +q(0.5).toFixed(3), p95: +q(0.95).toFixed(3), p99: +q(0.99).toFixed(3), max: +s[s.length - 1].toFixed(3) };
}

function summarizePass(p) {
  const iv = p.intervals.slice(2);
  const st = stats(iv);
  const fps = 1000 / st.mean;
  const median = st.p50;
  const hitches = iv.filter((x) => x > median * 1.5).length;
  return {
    fps: +fps.toFixed(1),
    low1: +(1000 / st.p99).toFixed(1),
    frameMs: st,
    hitches,
    hitchMsTotal: +iv.filter((x) => x > median * 1.5).reduce((s, x) => s + x - median, 0).toFixed(1),
    cpuMs: stats(p.cpu),
    gpuMs: stats(p.gpu),
  };
}

// Total self-ish time per event name on each thread (complete events only), top 25.
function summarizeTrace(events) {
  const names = new Map();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name);
  const tot = new Map();
  for (const e of events) {
    if (e.ph !== 'X' || !e.dur) continue;
    const th = names.get(e.pid + ':' + e.tid) || 'tid' + e.tid;
    const k = th + ' | ' + e.name;
    const v = tot.get(k) || { ms: 0, n: 0, max: 0 };
    v.ms += e.dur / 1000; v.n++; v.max = Math.max(v.max, e.dur / 1000);
    tot.set(k, v);
  }
  return [...tot.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 40)
    .map(([k, v]) => `${v.ms.toFixed(0).padStart(7)}ms n=${String(v.n).padStart(6)} max=${v.max.toFixed(1).padStart(6)}  ${k}`);
}

// Main-thread tasks over 15 ms, in time order, with their dominant child event.
function timelineTrace(events) {
  const nav = events.find((e) => e.name === 'navigationStart' || e.name === 'NavigationTiming');
  const names = new Map();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name);
  const thread = process.env.TRACE_THREAD || 'CrRendererMain';
  const main = events.filter((e) => e.ph === 'X' && names.get(e.pid + ':' + e.tid) === thread);
  const t0 = nav ? nav.ts : Math.min(...main.map((e) => e.ts));
  const tasks = main.filter((e) => e.name === 'ThreadControllerImpl::RunTask' && e.dur > 8000 && (e.ts - t0) < 1.0e6);
  return tasks.map((t) => {
    const kids = main.filter((e) => e.ts >= t.ts && e.ts + e.dur <= t.ts + t.dur && e !== t && e.name !== 'RunTask');
    const by = new Map();
    for (const k of kids) by.set(k.name, Math.max(by.get(k.name) || 0, k.dur));
    const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, d]) => n + ':' + (d / 1000).toFixed(0));
    return `${((t.ts - t0) / 1000).toFixed(0).padStart(6)}ms dur=${(t.dur / 1000).toFixed(0).padStart(4)}  ${top.join('  ')}`;
  });
}

const sharedProfile = WARM ? mkdtempSync(join(tmpdir(), 'atlas-bench-')) : null;

async function closeBrowser(proc) {
  // Graceful close so the HTTP and shader caches are flushed to the profile (warm runs reuse it).
  try {
    const v = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    const b = cdp(v.webSocketDebuggerUrl);
    await b.ready;
    await Promise.race([b.send('Browser.close'), sleep(3000)]);
    b.close();
  } catch {}
  for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100);
  if (proc.exitCode === null) proc.kill();
  await sleep(500);
}

async function runOnce(i) {
  const { proc, profile, ws } = await launch(sharedProfile || undefined);
  const c = cdp(ws);
  await c.ready;
  try {
    if (NULL_PLAN) await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__nullPlan = ${readFileSync(NULL_PLAN, 'utf8')};` });
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    // No Network domain: it buffers every response body for DevTools and throttles large transfers.
    // A fresh profile per run plus the bench server's no-store headers already make each load cold.
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SCRIPT });
    const loadEvents = [];
    if (TRACE_LOAD) {
      c.on((m) => { if (m.method === 'Tracing.dataCollected') loadEvents.push(...m.params.value); });
      await c.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'v8', 'gpu', 'toplevel', 'netlog', 'loading', 'viz', 'cc', 'benchmark', 'blink.user_timing', 'gpu.angle', 'disabled-by-default-gpu.angle', 'disabled-by-default-gpu.decoder'] }, transferMode: 'ReportEvents' });
    }
    // A visitor's browser is already open: let the fresh browser finish its own startup work
    // (window raster, GPU process warm-up) so it doesn't queue ahead of the page on the GPU.
    await sleep(2000);
    await c.send('Page.navigate', { url: URL_ });
    await sleep(300);
    const load = await evaluate(c, PAGE_PROBE);
    if (CAPTURE && i === 0) {
      const plan = await evaluate(c, PLAN_PROBE);
      writeFileSync(CAPTURE, JSON.stringify(plan));
      console.error(`captured ${plan.programs.length} programs, ${plan.gpu.length} geometry files -> ${CAPTURE}`);
    }
    if (WARM) await sleep(1500); // let cache writes land before the browser closes
    if (TRACE_LOAD) {
      const done = new Promise((r) => c.on((m) => m.method === 'Tracing.tracingComplete' && r()));
      await c.send('Tracing.end');
      await done;
      if (process.env.TRACE_DUMP) writeFileSync(process.env.TRACE_DUMP, JSON.stringify(loadEvents));
      load.trace = summarizeTrace(loadEvents);
      load.timeline = timelineTrace(loadEvents);
      load.resources = await evaluate(c, `performance.getEntriesByType('resource').map(r => [r.name.split('/').slice(-1)[0], Math.round(r.startTime), Math.round(r.responseStart), Math.round(r.responseEnd), r.encodedBodySize])`);
    }
    let path = null;
    let trace = null;
    if (PATH) {
      await sleep(500);
      const events = [];
      if (TRACE) {
        c.on((m) => { if (m.method === 'Tracing.dataCollected') events.push(...m.params.value); });
        await c.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'v8', 'gpu', 'viz', 'cc', 'toplevel'] }, transferMode: 'ReportEvents' });
      }
      const raw = await evaluate(c, PATH_PROBE, 120000);
      if (TRACE) {
        const done = new Promise((r) => c.on((m) => m.method === 'Tracing.tracingComplete' && r()));
        await c.send('Tracing.end');
        await done;
        trace = summarizeTrace(events);
      }
      path = { cold: summarizePass(raw.cold), warm: summarizePass(raw.warm) };
    }
    const gpuInfo = i <= 1 ? await evaluate(c, `(() => { const g = document.createElement('canvas').getContext('webgl2'); const d = g.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`) : undefined;
    return { load, path, gpuInfo, trace };
  } finally {
    c.close();
    await closeBrowser(proc);
    if (!WARM) try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

const results = [];
if (WARM) {
  const prime = await runOnce(0);
  console.error(`prime: view=${prime.load.viewComplete?.toFixed(0)} (not counted)`);
}
for (let i = 0; i < RUNS; i++) {
  const r = await runOnce(WARM ? i + 1 : i);
  results.push(r);
  if (has('--marks')) console.error(r.load.allMarks.join('  '));
  console.error(`run ${i + 1}/${RUNS}: firstFrame=${r.load.firstFrame?.toFixed(0)} ready=${r.load.ready?.toFixed(0)} view=${r.load.viewComplete?.toFixed(0)} gpu=${r.load.gpuComplete?.toFixed(0)} settled=${r.load.settled?.toFixed(0)}` +
    (r.path ? ` fps cold=${r.path.cold.fps} warm=${r.path.warm.fps} hitches=${r.path.cold.hitches}/${r.path.warm.hitches}` : ''));
}
const agg = (f) => stats(results.map(f).filter((x) => x != null));
if (sharedProfile) try { rmSync(sharedProfile, { recursive: true, force: true }); } catch {}
const summary = {
  url: URL_, mode: WARM ? 'warm' : 'cold', uncapped: UNCAPPED, runs: RUNS, gpu: results[0].gpuInfo,
  firstFrameMs: agg((r) => r.load.firstFrame),
  readyMs: agg((r) => r.load.ready),
  viewCompleteMs: agg((r) => r.load.viewComplete),
  gpuCompleteMs: agg((r) => r.load.gpuComplete),
  settledMs: agg((r) => r.load.settled),
  dataBytes: results[0].load.dataBytes, dataRequests: results[0].load.dataRequests,
  longTasksRun0: results[0].load.longTasks,
  fpsCold: agg((r) => r.path?.cold.fps), fpsWarm: agg((r) => r.path?.warm.fps),
  low1Cold: agg((r) => r.path?.cold.low1), low1Warm: agg((r) => r.path?.warm.low1),
  hitchesCold: agg((r) => r.path?.cold.hitches), hitchesWarm: agg((r) => r.path?.warm.hitches),
  maxFrameCold: agg((r) => r.path?.cold.frameMs.max), maxFrameWarm: agg((r) => r.path?.warm.frameMs.max),
  cpuWarm: results[0].path?.warm.cpuMs, gpuWarm: results[0].path?.warm.gpuMs,
  cpuCold: results[0].path?.cold.cpuMs, gpuCold: results[0].path?.cold.gpuMs,
};
for (const [k, v] of Object.entries(summary)) console.log(k.padEnd(16), JSON.stringify(v));
if (results[0].trace) console.log(results[0].trace.join('\n'));
if (results[0].load.timeline) console.log('--- load tasks >15ms\n' + results[0].load.timeline.join('\n'));
if (results[0].load.resources) console.log('--- resources [name,start,respStart,end,bytes]\n' + results[0].load.resources.map((r) => JSON.stringify(r)).join('\n'));
if (OUT) writeFileSync(OUT, JSON.stringify({ summary, results }, null, 1));
