export type ThemeName = 'night' | 'day' | 'radarNight' | 'radarDay';

export interface PaletteTheme {
  fogColor: string;
  fogColorRgba: [number, number, number, number];
  fogTint: string;
  fogTintRgba: [number, number, number, number];
  rowsHex: string[][];
  rowsRgba: [number, number, number, number][][];
}

export interface PalettesData {
  themes: Record<ThemeName, PaletteTheme>;
  waterDepth: {
    depthThreshold: number;
    night: string[];
    day: string[];
  };
  worldBounds: {
    tileSize: number;
    cols: number;
    rows: number;
    width: number;
    height: number;
    origin: [number, number];
  };
}

export interface MapLabel {
  id: string;
  name: string;
  category:
    | 'state'
    | 'county'
    | 'region'
    | 'city'
    | 'town'
    | 'island'
    | 'district'
    | 'landmark'
    | 'ocean'
    | 'waterway';
  ragePos: [number, number, number];
  pos: [number, number, number]; // Three.js Y-up [x, y, z]
  minZoom: number;
  maxZoom: number;
  priority: boolean;
}

export interface SectorInfo {
  sx: number;
  sz: number;
  file: string;
  bytes: number;
  vertices: number;
  triangles: number;
  layers: number[];
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
}

export interface ManifestData {
  version: number;
  sectorSize: number;
  layers: Record<string, { id: number; paletteRow: number }>;
  overview: {
    file: string;
    bytes: number;
    vertices: number;
    triangles: number;
    layers: number[];
    bboxMin: [number, number, number];
    bboxMax: [number, number, number];
  };
  buildings: {
    file: string;
    bytes: number;
    vertices: number;
    triangles: number;
    layers: number[];
    bboxMin: [number, number, number];
    bboxMax: [number, number, number];
  };
  sectors: SectorInfo[];
  stats: {
    sourceEntries: number;
    overviewMB: number;
    buildingsMB: number;
    sectorsMB: number;
    sectorCount: number;
  };
}

export interface LayerToggleState {
  water: boolean;
  terrain: boolean;
  highways: boolean;
  localRoads: boolean;
  lanesAndDetail: boolean;
  buildings: boolean;
  hdBuildings: boolean;
  reflections: boolean;
  labels: boolean;
  wireframe: boolean;
}

export interface CameraSnapshot {
  targetX: number;
  targetZ: number;
  distance: number;
  pitch: number;    // radians from vertical (0 = top-down, 1.05 = tilted 3D)
  bearing: number;  // radians around Y
  zoomFactor: number; // normalized GTA VI-like zoom scalar (0.01 = whole state .. 0.35 = street level)
}

export interface HoverInfo {
  worldPos: [number, number, number]; // Three.js Y-up
  ragePos: [number, number, number];  // RAGE Z-up (x, -z, y)
  nearestLabel?: string;
}

export interface RouteResult {
  points: [number, number, number][]; // Three.js Y-up polyline
  distanceMeters: number;
  nodeCount: number;
  etaSeconds: number;
}
