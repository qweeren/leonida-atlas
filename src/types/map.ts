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
  countyOutlines: boolean;
  interiors: boolean;
  blips: boolean;
  wireframe: boolean;
}

export interface CameraSnapshot {
  targetX: number;
  targetZ: number;
  distance: number;
  pitch: number;    // radians from vertical (0 = top-down, 1.134 = 65° max 3D tilt)
  bearing: number;  // radians around Y
  zoomFactor: number; // normalized GTA VI-like zoom scalar (0.04 = whole state .. 1.2 = street level)
}

export interface RegionPolygon {
  id: string;
  name: string;
  category: 'state' | 'county' | 'district' | 'city';
  rings: [number, number][][];
  bbox: [number, number, number, number]; // [minX, minZ, maxX, maxZ] in Three.js world XZ
}

export interface RegionsData {
  state: RegionPolygon | null;
  counties: RegionPolygon[];
  districts: RegionPolygon[];
  cities?: RegionPolygon[];
}

export interface MapPoi {
  id: string;
  name: string;
  category: string;
  tab: string;
  sprite: string;
  color: string;
  legend?: string;                   // the game's blip legend name, e.g. "Gun Store"
  group?: string;                    // blip group: store, store_priority, activity, property
  badge?: boolean;                   // drawn on the blip_location_bg badge (store_priority)
  pip?: [number, number];            // normalized zoom: dot below [1], hidden below [0]
  color2?: string;                   // secondary colour layer (badge glyph / icon edge)
  description?: string;              // the game's text for the place (label X_DESC)
  scale?: number[];                  // blip style base scale + 5 per-map overrides (bc99cbff)
  scaleRamp?: number[];              // [from, to, minScale, maxScale] (3b62c448); driver unknown, not applied
  pos: [number, number, number];     // Three.js Y-up [x, y, z]
  ragePos: [number, number, number]; // RAGE Z-up [x, y, z]
}

export interface InteriorSectorInfo {
  sx: number;
  sz: number;
  file: string;
  floors: number[];
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  triangles: number;
}

export interface InteriorsManifest {
  sectorSize: number;
  dayPalette: string[];
  nightPalette: string[];
  sectors: InteriorSectorInfo[];
  interiorsCount: number;
}

export interface HoverInfo {
  worldPos: [number, number, number]; // Three.js Y-up
  ragePos: [number, number, number];  // RAGE Z-up (x, -z, y)
  nearestLabel?: string;
  hoveredPoi: MapPoi | null;
  hoveredCounty: string | null;
}

export interface RouteResult {
  points: [number, number, number][]; // Three.js Y-up polyline
  distanceMeters: number;
  nodeCount: number;
  etaSeconds: number;
}
