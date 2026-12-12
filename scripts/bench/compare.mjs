// Compares app and null-reference load results from bench.mjs --out files.
// Usage: node scripts/bench/compare.mjs app.json null.json [label]
// For each mark (GPU done: a fence after the view-complete frame has signaled, so the GPU has
// executed that frame and everything before it, draw-time shader compiles and uploads included): mean, sd, min, and the app - null difference of means with a bootstrap 95% CI
// (10 000 resamples). The null page does a strict subset of the work the app must do, so its
// times are a lower bound; the CI says how far above that bound the app sits.
import { readFileSync } from 'node:fs';

const [appFile, nullFile, label = ''] = process.argv.slice(2);
const load = (f) => JSON.parse(readFileSync(f, 'utf8')).results.map((r) => r.load);
const app = load(appFile);
const nul = load(nullFile);

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
// Deterministic PRNG so the CI is reproducible.
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const resample = (a) => a.map(() => a[Math.floor(rnd() * a.length)]);

function diffCI(a, b, n = 10000) {
  const d = [];
  for (let i = 0; i < n; i++) d.push(mean(resample(a)) - mean(resample(b)));
  d.sort((x, y) => x - y);
  return [d[Math.floor(0.025 * n)], d[Math.floor(0.975 * n)]];
}

const f = (x) => x.toFixed(0).padStart(5);
console.log(`\n${label}  app n=${app.length}  null n=${nul.length}   (ms from navigation start)`);
console.log('mark            app mean   sd  min | null mean   sd  min | app-null  95% CI');
for (const [k, name] of [['firstFrame', 'first frame'], ['ready', 'ready'], ['viewComplete', 'view complete'], ['gpuComplete', 'GPU done']]) {
  const a = app.map((r) => r[k]).filter((x) => x != null);
  const b = nul.map((r) => r[k]).filter((x) => x != null);
  const [lo, hi] = diffCI(a, b);
  console.log(
    `${name.padEnd(14)} ${f(mean(a))}  ${f(sd(a))} ${f(Math.min(...a))} | ${f(mean(b))}  ${f(sd(b))} ${f(Math.min(...b))} | ${f(mean(a) - mean(b))}  [${lo.toFixed(0)}, ${hi.toFixed(0)}]`
  );
}
