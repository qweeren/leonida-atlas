// Minimal static server for benchmarking: serves dist/ (and scripts/bench/ under /bench/) uncompressed,
// no caching, keep-alive. Removes server-side compression cost from load measurements so the
// numbers describe the app, not the server.  Usage: node scripts/bench/serve.mjs [port]
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const root = resolve('dist');
const benchRoot = resolve('scripts/bench');
const port = +(process.argv[2] || 4174);
// --cache: let the browser cache everything (repeat-visit measurements); default is no-store.
const cacheControl = process.argv.includes('--cache') ? 'public, max-age=31536000, immutable' : 'no-store';
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let base = root;
  if (p.startsWith('/bench/')) { base = benchRoot; p = p.slice(6); }
  if (p.endsWith('/')) p += 'index.html';
  const file = normalize(join(base, p));
  if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
  let st;
  try { st = statSync(file); } catch { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'Content-Type': types[extname(file)] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': cacheControl,
  });
  createReadStream(file, { highWaterMark: 1 << 20 }).pipe(res);
}).listen(port, 'localhost', () => console.log(`bench server http://localhost:${port}/`));
