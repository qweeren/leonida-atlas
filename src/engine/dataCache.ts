import { bootFetchBuffer, takeBootResponse } from './boot';

// One request per data file for the whole app. JSON is parsed once and shared (callers must not
// mutate it); the first call for a URL consumes the matching <link rel="preload"> in index.html.
const json = new Map<string, Promise<unknown>>();

async function ok(url: string): Promise<Response> {
  const r = await (takeBootResponse(url) ?? fetch(url));
  if (!r.ok) throw new Error(`Failed to fetch ${url}: ${r.status}`);
  return r;
}

export function fetchJson<T = unknown>(url: string): Promise<T> {
  let p = json.get(url);
  if (!p) {
    p = ok(url).then((r) => r.json());
    json.set(url, p);
  }
  return p as Promise<T>;
}

export const fetchJsonOptional = <T = unknown>(url: string): Promise<T | null> => fetchJson<T>(url).catch(() => null);

// Geometry goes through the boot worker when there is one, so a busy main thread never stalls a download.
const rawBuffer = (url: string): Promise<ArrayBuffer> =>
  bootFetchBuffer ? bootFetchBuffer(url) : ok(url).then((r) => r.arrayBuffer());

const prefetched = new Map<string, Promise<ArrayBuffer>>();

/** Starts a geometry download now; the next fetchBuffer for the URL takes it. */
export function prefetchBuffer(url: string): void {
  if (prefetched.has(url)) return;
  const p = rawBuffer(url);
  p.catch(() => {});
  prefetched.set(url, p);
}

export function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const p = prefetched.get(url);
  if (p) {
    prefetched.delete(url);
    return p;
  }
  return rawBuffer(url);
}
