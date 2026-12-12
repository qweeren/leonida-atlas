import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

import { createEarlyRenderer } from './engine/boot';
import { MapEngine, prewarmMapPrograms } from './engine/MapEngine';
import { fetchJson } from './engine/dataCache';
import type { ManifestData } from './types/map';

// Start the starting view's sector downloads first (the manifest is already in by now), then build
// the renderer and start compiling, all before React renders.
const manifest = await fetchJson<ManifestData>('/data/manifest.json').catch(() => null);
if (manifest) MapEngine.prefetchStartView(manifest, window.innerWidth, window.innerHeight);
createEarlyRenderer();
prewarmMapPrograms();

// No StrictMode: its dev double-mount built the WebGL context and fetched the map twice per load.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
