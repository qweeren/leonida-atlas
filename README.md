# Leonida Atlas — Interactive 3D GTA VI Map

An interactive WebGL2 / Three.js 3D cartographic web application that extracts and renders **GTA VI's actual in-game 3D pause/radar map** from your own local game files — complete with 3D buildings, dynamic zoom-level LOD transitions, official color palettes, ported GTA VI map shaders, 136 localized Leonida labels, and real A* GPS road routing.

> **No game assets are committed to this repository.** All extracted meshes, palettes, labels, and road graphs live under `public/data/` and `work/`, which are `.gitignore`d. You supply your own local copy of the game files.

## What makes this different from 2D map websites

- **Real 3D map geometry (`maptile_3d01_*` + `*_building_int_*`)**: Extracted directly from `levels.rpf` — 1,150 3D tiles spanning ocean bathymetry, coastal shallows, topographic terrain (up to Mount Kalaga), A+/A/B/C/D road tiers, lane markings, rail, runways, racetracks, tunnels, standard 3D buildings, HD hero buildings, helipads, and water reflections.
- **Dynamic zoom-level transitions**: Mirrors GTA VI's in-game map behavior (`data.rpf@1c2fb000`) — smooth camera tilt from state overview into 3D perspective, progressive road/lane/building/HD-building fade-ins, and 2D/3D mode switching (`T`).
- **Official GTA VI palettes & ported shaders**: Uses the exact Night, Day, Radar Night, and Radar Day color tables decoded from `data\01c2a9000.pso`, rendered with custom GLSL shaders ported from `PS_MinimapDraw_65e26d92_Wrapped` (L1 Spherical Harmonics 3D lighting, vertex AO, atmospheric fog) and `PS_MinimapWaterDraw_1c76317a_Wrapped` (animated quintic value-noise wave shimmer).
- **136 official region & landmark labels**: Decoded with their exact 3D world positions, zoom envelopes, and localized English names from GXT2 (`data.rpf@19be010`).
- **Real GPS pathfinding**: In-browser A* routing across 59,186 real land road nodes and 135,126 directed road edges extracted from `levels.rpf`.

## Quick Start

1. Install dependencies:
   ```powershell
   npm install
   ```

2. Configure your local paths by copying `config.example.json` to `config.local.json` (git-ignored) and pointing to your local game dump and [SixNG](https://github.com/holdmysocks/SixNG) CLI + index directory:
   ```json
   {
     "gameDir": "C:\\Path\\To\\GTA6-xbox-dump",
     "sixngExe": "C:\\Path\\To\\sixng.exe",
     "sixngWorkDir": "C:\\Path\\To\\sixng\\work"
   }
   ```

3. Run the extraction & tile-packing pipeline:
   ```powershell
   npm run extract
   ```

4. Launch the interactive 3D web app:
   ```powershell
   npm run dev
   ```

## Controls

| Action | Control |
| --- | --- |
| Pan | Left-drag or `W A S D` / Arrow keys |
| Orbit & Tilt 3D | Right-drag (or `Ctrl` + Left-drag) / `Q` `E` |
| Zoom | Mouse wheel or `+` / `-` |
| Toggle 3D / 2D | `T` |
| Toggle Night / Day | `N` |
| Reset North | `R` |
| Recenter Vice City | `Space` |
| Place GPS Waypoints (A → B) | `Shift` + Click (or toggle **GPS** mode) |
