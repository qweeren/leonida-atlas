// Pixel comparison of two builds of the map at the same view.
// Usage: node scripts/bench/pixeldiff.mjs URL_A URL_B [runs]
// Loads each URL `runs` times (fresh profile), waits for atlas:sectors-settled + 2 s, reads the canvas
// inside a frame (after the map's own draw), and compares A vs A (noise: animated water, timing) and
// A vs B. The builds match if A vs B stays within the A vs A noise.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [A, B, runsArg = '2'] = process.argv.slice(2);
const RUNS = +runsArg;
const PORT = 9334;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cdp(ws) {
  const s = new WebSocket(ws);
  let id = 0;
  const pending = new Map();
  s.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  return {
    ready: new Promise((r) => (s.onopen = r)),
    send: (method, params = {}) => new Promise((r) => { pending.set(++id, r); s.send(JSON.stringify({ id, method, params })); }),
    close: () => s.close(),
  };
}

const GRAB = `(async () => {
  const t0 = Date.now();
  while (!performance.getEntriesByName('atlas:sectors-settled').length && Date.now() - t0 < 60000) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 2000));
  const c = document.querySelector('canvas');
  const gl = c.getContext('webgl2');
  return await new Promise(res => requestAnimationFrame(() => {
    const px = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let s = ''; for (let i = 0; i < px.length; i += 8192) s += String.fromCharCode.apply(null, px.subarray(i, i + 8192));
    res({ w: c.width, h: c.height, b64: btoa(s) });
  }));
})()`;

async function grab(url) {
  const profile = mkdtempSync(join(tmpdir(), 'atlas-bench-'));
  const proc = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--window-size=1920,1080', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    try { ws = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
    if (!ws) await sleep(200);
  }
  const c = cdp(ws);
  await c.ready;
  await c.send('Page.navigate', { url });
  await sleep(500);
  const r = await c.send('Runtime.evaluate', { expression: GRAB, awaitPromise: true, returnByValue: true });
  c.close();
  proc.kill();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  const v = r.result.result.value;
  return { w: v.w, h: v.h, px: Buffer.from(v.b64, 'base64') };
}

function diff(x, y) {
  let n = 0, max = 0, big = 0;
  for (let i = 0; i < x.px.length; i += 4) {
    const d = Math.max(Math.abs(x.px[i] - y.px[i]), Math.abs(x.px[i + 1] - y.px[i + 1]), Math.abs(x.px[i + 2] - y.px[i + 2]));
    if (d) n++;
    if (d > 8) big++;
    if (d > max) max = d;
  }
  const tot = x.px.length / 4;
  const hist = [0, 0, 0, 0, 0];
  const rows = new Array(8).fill(0);
  for (let i = 0; i < x.px.length; i += 4) {
    const d = Math.max(Math.abs(x.px[i] - y.px[i]), Math.abs(x.px[i + 1] - y.px[i + 1]), Math.abs(x.px[i + 2] - y.px[i + 2]));
    hist[Math.min(d, 4)]++;
    if (d) rows[Math.floor((i / 4 / x.w) / x.h * 8)]++;
  }
  return `levels 1..4: ${hist.slice(1).map((h) => (100 * h / tot).toFixed(2) + '%').join(' ')}  by eighth (bottom->top): ${rows.map((r) => (800 * r / tot).toFixed(0)).join(' ')}%  ` + `differing px ${(100 * n / tot).toFixed(3)}%  >8 levels ${(100 * big / tot).toFixed(3)}%  max ${max}`;
}

const a = [], b = [];
for (let i = 0; i < RUNS; i++) { a.push(await grab(A)); b.push(await grab(B)); }
for (let i = 1; i < RUNS; i++) console.log(`A vs A (noise): ${diff(a[0], a[i])}`);
for (let i = 1; i < RUNS; i++) console.log(`B vs B (noise): ${diff(b[0], b[i])}`);
for (let i = 0; i < RUNS; i++) console.log(`A vs B:         ${diff(a[0], b[i])}`);
