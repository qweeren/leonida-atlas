import * as THREE from 'three';
import { steppedDistance } from './gameZoom';
import type {
  CameraSnapshot,
  HoverInfo,
  InteriorSectorInfo,
  InteriorsManifest,
  LayerToggleState,
  ManifestData,
  MapLabel,
  MapPoi,
  PalettesData,
  RegionPolygon,
  RegionsData,
  RouteResult,
  SectorInfo,
  ThemeName,
} from '../types/map';
import type { PaletteTheme } from '../types/map';
import {
  buildPaletteArray,
  createInteriorMaterial,
  createLayerMaterial,
  createOutlinePostMaterial,
  setOutlineTargetSize,
  parseHexPalette,
  type InteriorShaderUniforms,
  type LayerShaderUniforms,
  type OutlinePostUniforms,
  metaTwinOf,
  beginMetaPass,
} from './shaders';
import { fetchLmap, type ParsedLayerGroup } from './TileLoader';
import { fetchJson, fetchJsonOptional, prefetchBuffer } from './dataCache';
import { GBuffer, peekEarly, takeMrtTarget, takeRenderer } from './boot';
import { RoadRouter } from './Router';

// Palette values are sRGB and the shaders write them unconverted, so keep them raw.
function rawColor(rgba: number[]): THREE.Color {
  return new THREE.Color().setRGB(rgba[0], rgba[1], rgba[2], THREE.LinearSRGBColorSpace);
}

export interface EngineCallbacks {
  onLoadingProgress?: (status: string, progress: number) => void;
  onViewComplete?: () => void;
  onReady?: (stats: { overviewTris: number; totalSectors: number; roadsReady: boolean }) => void;
  onCameraMove?: (snap: CameraSnapshot) => void;
  onHover?: (info: HoverInfo | null) => void;
  onHoveredPoiChange?: (poi: MapPoi | null) => void;
  onMapClick?: (worldPos: [number, number, number], isShift: boolean) => void;
  onRouteChange?: (
    route: RouteResult | null,
    start: [number, number, number] | null,
    end: [number, number, number] | null
  ) => void;
  onSectorsLoaded?: (loaded: number, total: number) => void;
  onNearbyFloorsChange?: (floors: number[]) => void;
  onCustomMarkersChange?: (markers: [number, number, number][]) => void;
  onFrameLabels?: (camera: THREE.PerspectiveCamera, width: number, height: number, zoomFactor: number) => void;
  onFrameBlips?: (camera: THREE.PerspectiveCamera, width: number, height: number, zoomFactor: number) => void;
}

const DEFAULT_LAYERS: LayerToggleState = {
  water: true,
  terrain: true,
  highways: true,
  localRoads: true,
  lanesAndDetail: true,
  buildings: true,
  hdBuildings: true,
  reflections: true,
  labels: true,
  countyOutlines: true,
  interiors: true,
  blips: true,
  wireframe: false,
};

// Authentic GTA VI Pause Map camera constants (from UIMapViewNavigable & 1c2fb000)
const CAMERA_FOV = 20;
const CAMERA_NEAR = 12;
const CAMERA_FAR = 95000;
const MIN_DISTANCE = 600;
const MAX_DISTANCE = 48000;
const INITIAL_DISTANCE = 14800;
const ZOOM_TILT_START = 0.1;
const ZOOM_TILT_END = 0.583333;
const INITIAL_TILT_RAD = (45 * Math.PI) / 180;
const MAX_TILT_RAD = (65 * Math.PI) / 180;
const KALAGA_CENTER_X = -3450;
const KALAGA_CENTER_Z = -6450; // RAGE Y = +6450 -> Three.js Z = -6450
const KALAGA_INNER_R = 750;
const KALAGA_OUTER_R = 1500;
const KALAGA_MIN_DIST = 1650;
const POI_SNAP_RADIUS_PX = 28;

// Programs depend on the shader code and material flags, not on palette values, so every map
// program can start compiling (in parallel, off the main thread) as soon as the bundle runs, with
// placeholder colours; the engine's materials then reuse them from three.js's program cache.
const PLACEHOLDER_THEME: PaletteTheme = {
  fogColor: '#000000',
  fogColorRgba: [0, 0, 0, 1],
  fogTint: '#000000',
  fogTintRgba: [0, 0, 0, 1],
  rowsHex: [],
  rowsRgba: [],
};
let prewarmed: Promise<unknown> | null = null;

/** A scene of the same meshes with their meta-pass materials, for compiling the twins. */
function metaScene(world: THREE.Scene): THREE.Scene {
  const s = new THREE.Scene();
  for (const o of world.children) {
    const m = o as THREE.Mesh;
    const t = new THREE.Mesh(m.geometry, metaTwinOf(m.material as THREE.Material));
    t.frustumCulled = false;
    s.add(t);
  }
  return s;
}

// Draws nothing: every vertex lands outside clip space. Drawing a mesh with it once makes three.js
// send all of its buffers (indices included, which only upload at draw time) to the GPU, so geometry
// can upload as each file arrives instead of all at once in the first real frame.
let uploadMaterial: THREE.RawShaderMaterial | null = null;
function getUploadMaterial(): THREE.RawShaderMaterial {
  uploadMaterial ??= new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'in vec3 position;\nvoid main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
    fragmentShader: 'precision lowp float;\nout vec4 c;\nvoid main() { c = vec4(0.0); }',
    depthTest: false,
    depthWrite: false,
    colorWrite: false,
  });
  return uploadMaterial;
}

export function prewarmMapPrograms(): void {
  const e = peekEarly();
  if (!e || prewarmed) return;
  const geo = precompileGeometry();
  const palette = buildPaletteArray(PLACEHOLDER_THEME);
  const world = new THREE.Scene();
  const mats: THREE.Material[] = [createInteriorMaterial()];
  for (let id = 0; id <= 16; id++) mats.push(createLayerMaterial(id, 0, palette, PLACEHOLDER_THEME, true));
  for (const mat of mats) {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    world.add(m);
  }
  const post = new THREE.Scene();
  const up = new THREE.Mesh(geo, getUploadMaterial());
  up.frustumCulled = false;
  post.add(up);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), createOutlinePostMaterial(CAMERA_NEAR, CAMERA_FAR, false));
  quad.frustumCulled = false;
  post.add(quad);
  const cam = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR);
  // compile() only issues the work (it runs on ANGLE's worker threads). Not compileAsync: its
  // readiness polls are synchronous GPU round trips every 10 ms, each stalling the main thread
  // while the GPU process is busy; the first real draw waits once if a program isn't done yet.
  e.renderer.setRenderTarget(e.target.color);
  e.renderer.compile(world, cam);
  e.renderer.setRenderTarget(e.target.meta);
  e.renderer.compile(metaScene(world), cam);
  e.renderer.setRenderTarget(null);
  e.renderer.compile(post, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  // three.js reads each program's uniforms and attributes on first draw, a synchronous round trip
  // that waits for everything queued before it. Read them now, back to back, while the queue holds
  // only these compiles, instead of one by one in the first frame behind 65 MB of uploads.
  for (const p of e.renderer.info.programs ?? []) {
    const wp = p as unknown as { getUniforms(): unknown; getAttributes(): unknown };
    wp.getUniforms();
    wp.getAttributes();
  }
  prewarmed = Promise.resolve();
}

// A one-triangle stand-in with the map's vertex layout, for compiling ahead of the data.
function precompileGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(9), 3, true));
  geo.setAttribute('aColor0', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
  geo.setAttribute('aColor1', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  return geo;
}

export class MapEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private overlayScene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private callbacks: EngineCallbacks;

  // 2-Pass MRT + Outline Post-Processing
  private mrtTarget!: GBuffer;
  private postScene: THREE.Scene;
  private postCamera: THREE.OrthographicCamera;
  private outlinePostMaterial!: THREE.ShaderMaterial;

  private palettes!: PalettesData;
  private manifest!: ManifestData;
  private labels: MapLabel[] = [];
  private pois: MapPoi[] = [];
  private regions: RegionsData | null = null;
  private interiorsManifest: InteriorsManifest | null = null;
  private router = new RoadRouter();

  private themeName: ThemeName = 'day';
  private sharedPalette: THREE.Vector3[] = [];
  private layerMaterials = new Map<number, THREE.ShaderMaterial>();
  private layerMeshes = new Map<number, THREE.Mesh[]>();
  private layerToggles: LayerToggleState = { ...DEFAULT_LAYERS };
  private layerOpacity: number[] = [];
  private lastSnap: CameraSnapshot | null = null;

  // Spatial sector streaming state
  private loadedSectors = new Set<string>();
  private pendingSectors = new Set<string>();
  private sectorQueue: SectorInfo[] = [];
  private activeFetches = 0;
  private readonly maxConcurrentFetches = 6;
  // Parsed sectors waiting to be added; one per frame so a frame never uploads several at once.
  private sectorAdds: { sector: SectorInfo; groups: ParsedLayerGroup[] }[] = [];

  // Multi-floor interior streaming state
  private interiorMaterial!: THREE.ShaderMaterial;
  private loadedInteriorSectors = new Set<string>();
  private pendingInteriorSectors = new Set<string>();
  private interiorSectorMeshes: { sector: InteriorSectorInfo; floor: number; mesh: THREE.Mesh }[] = [];
  private activeFloor = 0;
  private nearbyFloorsKey = '';

  // County & region outline state
  private regionsGroup = new THREE.Group();
  private countyLines: { name: string; poly: RegionPolygon; line: THREE.LineLoop; mat: THREE.LineBasicMaterial }[] = [];
  private hoveredCounty: string | null = null;
  private wheelAccum = 0;

  // 3D Cursor reticle & custom markers
  private reticleGroup = new THREE.Group();
  private reticleOuterMat!: THREE.MeshBasicMaterial;
  private reticleInnerMat!: THREE.MeshBasicMaterial;
  private hasHoverPos = false;
  private lastHoverWorld: [number, number, number] = [0, 0, 0];
  private hoveredPoi: MapPoi | null = null;

  private markersGroup = new THREE.Group();
  private customMarkers: [number, number, number][] = [];

  // Camera state (smoothly damped)
  private target = new THREE.Vector3(-900, 0, -500);
  private desiredTarget = new THREE.Vector3(-900, 0, -500);
  private distance = INITIAL_DISTANCE;
  private desiredDistance = INITIAL_DISTANCE;
  private pitch = 0.62;
  private desiredPitch = 0.62;
  private bearing = 0.0;
  private desiredBearing = 0.0;
  private perspective3D = true;
  private autoTilt = true;
  private heightScale = 1.0;

  // Fly-to animation
  private flyAnim: {
    startTime: number;
    duration: number;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromDist: number;
    toDist: number;
    fromPitch: number;
    toPitch: number;
    fromBearing: number;
    toBearing: number;
  } | null = null;

  // Input interaction state
  private isDragging = false;
  private dragButton = 0;
  private lastPointer = { x: 0, y: 0 };
  private pointerDownPos = { x: 0, y: 0 };
  private keysPressed = new Set<string>();
  private kbForward = new THREE.Vector3();
  private kbRight = new THREE.Vector3();
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // GPS route & waypoint visuals
  private gpsGroup = new THREE.Group();
  private gpsStart: [number, number, number] | null = null;
  private gpsEnd: [number, number, number] | null = null;
  private routeMaterial: THREE.ShaderMaterial | null = null;
  private waypointPulseRing: THREE.Mesh | null = null;
  private currentRoute: RouteResult | null = null;

  // Sun angle
  private sunAzimuth = 42;
  private sunElevation = 52;

  private rafId = 0;
  private clock = new THREE.Clock();
  private disposed = false;
  private lastStreamCheck = 0;

  /**
   * Requests the sectors the starting view will need as soon as the bundle runs, before the
   * renderer exists. Uses the engine's own camera code on a bare instance, so the set is exactly
   * the one the engine's view-first streaming asks for later.
   */
  static prefetchStartView(manifest: ManifestData, width: number, height: number): void {
    const e = Object.create(MapEngine.prototype) as MapEngine;
    e.target = new THREE.Vector3(-900, 0, -500);
    e.desiredTarget = e.target.clone();
    e.distance = e.desiredDistance = INITIAL_DISTANCE;
    e.pitch = e.desiredPitch = 0.62;
    e.bearing = e.desiredBearing = 0;
    e.perspective3D = true;
    e.autoTilt = true;
    e.camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, CAMERA_NEAR, CAMERA_FAR);
    e.parseHashCamera();
    e.pitch = e.computeAutoPitch(e.distance);
    e.updateCameraPosition();
    const m = new THREE.Matrix4().multiplyMatrices(e.camera.projectionMatrix, e.camera.matrixWorldInverse);
    const f = new THREE.Frustum().setFromProjectionMatrix(m);
    const box = new THREE.Box3();
    const radius = Math.min(Math.max(e.distance * 0.9, 2800), 9500);
    for (const s of manifest.sectors) {
      const dx = 0.5 * (s.bboxMin[0] + s.bboxMax[0]) - e.target.x;
      const dz = 0.5 * (s.bboxMin[2] + s.bboxMax[2]) - e.target.z;
      if (dx * dx + dz * dz > radius * radius) continue;
      box.min.fromArray(s.bboxMin);
      box.max.fromArray(s.bboxMax);
      if (f.intersectsBox(box)) prefetchBuffer(`/data/${s.file}`);
    }
  }

  constructor(container: HTMLElement, callbacks: EngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#060514');

    this.overlayScene = new THREE.Scene();
    this.overlayScene.add(this.regionsGroup);
    this.overlayScene.add(this.gpsGroup);
    this.overlayScene.add(this.markersGroup);
    this.overlayScene.add(this.reticleGroup);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, w / h, CAMERA_NEAR, CAMERA_FAR);

    this.renderer = takeRenderer();
    const dpr = Math.min(window.devicePixelRatio, 2);
    // The early renderer is usually sized already; resizing again would reallocate the buffer.
    const cur = this.renderer.getSize(new THREE.Vector2());
    if (this.renderer.getPixelRatio() !== dpr || cur.x !== w || cur.y !== h) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h);
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    // Initialize 2-pass MRT render target + outline post-processing quad
    const rw = Math.max(1, Math.floor(w * dpr));
    const rh = Math.max(1, Math.floor(h * dpr));
    this.mrtTarget = takeMrtTarget(rw, rh);

    this.outlinePostMaterial = createOutlinePostMaterial(CAMERA_NEAR, CAMERA_FAR, false);
    const postU = this.outlinePostMaterial.uniforms as OutlinePostUniforms;
    postU.tColor.value = this.mrtTarget.color.texture;
    postU.tMeta.value = this.mrtTarget.meta.texture;
    postU.tDepth.value = this.mrtTarget.color.depthTexture;
    setOutlineTargetSize(this.outlinePostMaterial, rw, rh);

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.outlinePostMaterial);
    quad.frustumCulled = false;
    this.postScene.add(quad);

    this.interiorMaterial = createInteriorMaterial();
    if (location.hostname === "localhost") (window as unknown as { __atlas: MapEngine }).__atlas = this;
    this.initReticle();
    this.bindEvents();
  }

  private initReticle(): void {
    const outerGeo = new THREE.RingGeometry(14, 18, 36);
    outerGeo.rotateX(-Math.PI / 2);
    this.reticleOuterMat = new THREE.MeshBasicMaterial({
      color: 0xfd8ab4,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const outerMesh = new THREE.Mesh(outerGeo, this.reticleOuterMat);

    const innerGeo = new THREE.RingGeometry(3, 5.5, 24);
    innerGeo.rotateX(-Math.PI / 2);
    this.reticleInnerMat = new THREE.MeshBasicMaterial({
      color: 0x22e8cd,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const innerMesh = new THREE.Mesh(innerGeo, this.reticleInnerMat);

    this.reticleGroup.add(outerMesh);
    this.reticleGroup.add(innerMesh);
    this.reticleGroup.visible = false;
  }

  async init(): Promise<{
    manifest: ManifestData;
    palettes: PalettesData;
    labels: MapLabel[];
    pois: MapPoi[];
    regions: RegionsData | null;
  }> {
    this.callbacks.onLoadingProgress?.('Loading Leonida metadata & palettes...', 10);

    // Every request starts now (most are already in flight from index.html's preloads); geometry is
    // added as each file arrives instead of one file after another.
    const palP = fetchJson<PalettesData>('/data/palettes.json');
    const manP = fetchJson<ManifestData>('/data/manifest.json');
    const labP = fetchJson<{ labels?: MapLabel[] }>('/data/labels.json');
    const regP = fetchJsonOptional<RegionsData>('/data/regions.json');
    const poiP = fetchJsonOptional<MapPoi[] | { pois?: MapPoi[] }>('/data/pois.json');
    const intP = fetchJsonOptional<InteriorsManifest>('/data/interiors_manifest.json');
    const roadsP = this.router.load('/data/roads.bin');

    let palettes: PalettesData, manifest: ManifestData;
    try {
      [palettes, manifest] = await Promise.all([palP, manP]);
    } catch {
      throw new Error('Map data missing in public/data/. Run `npm run extract` first.');
    }
    this.palettes = palettes;
    this.manifest = manifest;
    const overviewP = fetchLmap(`/data/${this.manifest.overview.file}`);
    const buildingsP = this.manifest.buildings ? fetchLmap(`/data/${this.manifest.buildings.file}`) : Promise.resolve([]);

    this.initMaterials();
    this.parseHashCamera();
    if (this.perspective3D && this.autoTilt) {
      this.pitch = this.computeAutoPitch(this.distance);
      this.desiredPitch = this.pitch;
    }
    this.updateCameraPosition();
    // Sectors for the starting view stream alongside the overview rather than after it.
    this.updateSectorStreaming(true);
    // Shader programs compile (in parallel, off the draw path) while geometry is still downloading.
    this.precompile();

    const [labJson, regRes, poiRes, intRes] = await Promise.all([labP.catch(() => ({ labels: [] })), regP, poiP, intP]);
    this.labels = labJson.labels || [];
    if (regRes) {
      this.regions = regRes;
      // Area outlines are drawn by AreaOutlineOverlay (the hovered area only, as in game).
    }
    if (poiRes) {
      this.pois = Array.isArray(poiRes) ? poiRes : poiRes.pois || [];
    }
    if (intRes) {
      this.interiorsManifest = intRes;
      this.updateInteriorPalette();
    }

    this.callbacks.onLoadingProgress?.('Streaming 3D terrain & ocean geometry...', 35);
    // 'ready' is queued as soon as the last piece is in, so the frame that first draws the complete
    // view is the one that carries the mark; awaiting the promises below would resume only after
    // that frame and push the mark a frame later, behind the GPU finishing the first frames.
    let roadsIn = false;
    let buildingsIn = false;
    let overviewIn = false;
    const readyCheck = () => {
      if (roadsIn && buildingsIn && overviewIn) this.markOnce('atlas:ready');
    };
    roadsP.then(() => { roadsIn = true; readyCheck(); }, () => {});
    const buildingsAdded = buildingsP.then((g) => {
      this.preupload(g);
      if (!this.disposed) this.addGroupsToScene(g, 'buildings');
      buildingsIn = true;
      readyCheck();
    });
    overviewP.then((g) => this.preupload(g)).catch(() => {});
    const overviewGroups = await overviewP;
    this.addGroupsToScene(overviewGroups, 'overview');
    overviewIn = true;
    readyCheck();

    // Start render loop immediately
    this.clock.start();
    this.animate();

    this.callbacks.onLoadingProgress?.('Streaming 3D city skylines...', 72);
    const [roadsReady] = await Promise.all([roadsP, buildingsAdded]);

    this.callbacks.onLoadingProgress?.('Ready', 100);
    this.markOnce('atlas:ready');
    this.callbacks.onReady?.({
      overviewTris: this.manifest.overview.triangles + (this.manifest.buildings?.triangles || 0),
      totalSectors: this.manifest.sectors.length,
      roadsReady,
    });

    this.updateSectorStreaming(true);

    return {
      manifest: this.manifest,
      palettes: this.palettes,
      labels: this.labels,
      pois: this.pois,
      regions: this.regions,
    };
  }

  private initMaterials(): void {
    const theme = this.palettes.themes[this.themeName];
    this.sharedPalette = buildPaletteArray(theme);
    this.scene.background = rawColor(theme.fogColorRgba);
    const isDay = this.themeName === 'day' || this.themeName === 'radarDay';

    (this.outlinePostMaterial.uniforms as OutlinePostUniforms).uIsDay.value = isDay ? 1.0 : 0.0;

    for (const [, def] of Object.entries(this.manifest.layers)) {
      const mat = createLayerMaterial(def.id, def.paletteRow, this.sharedPalette, theme, isDay);
      this.layerMaterials.set(def.id, mat);
      this.layerMeshes.set(def.id, []);
    }
    this.updateSunUniforms();
  }

  // Compiles every map program up front with KHR_parallel_shader_compile (compileAsync), against the
  // same render target and attribute layout the real draws use, so no frame stalls on a compile when
  // a layer first fades in.
  /** Issues compiles for every map program (normally already done at boot, so found cached). */
  private precompile(): void {
    const geo = precompileGeometry();
    const world = new THREE.Scene();
    for (const mat of [...this.layerMaterials.values(), this.interiorMaterial]) {
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      world.add(m);
    }
    this.renderer.setRenderTarget(this.mrtTarget.color);
    this.renderer.compile(world, this.camera);
    this.renderer.setRenderTarget(this.mrtTarget.meta);
    this.renderer.compile(metaScene(world), this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.compile(this.postScene, this.postCamera);
  }

  private updateInteriorPalette(): void {
    if (!this.interiorsManifest) return;
    const isDay = this.themeName === 'day' || this.themeName === 'radarDay';
    const hex = isDay ? this.interiorsManifest.dayPalette : this.interiorsManifest.nightPalette;
    if (hex && hex.length > 0) {
      const next = parseHexPalette(hex);
      const u = this.interiorMaterial.uniforms as InteriorShaderUniforms;
      for (let i = 0; i < 10; i++) {
        u.uInteriorPalette.value[i].copy(next[i]);
      }
    }
  }

  private addGroupsToScene(groups: ParsedLayerGroup[], tag: string): void {
    for (const g of groups) {
      const mat = this.layerMaterials.get(g.layerId);
      if (!mat) continue;
      const mesh = new THREE.Mesh(g.geometry, mat);
      mesh.name = `${tag}_layer_${g.layerId}`;
      mesh.frustumCulled = true;
      mesh.renderOrder = g.layerId;
      this.scene.add(mesh);
      this.layerMeshes.get(g.layerId)?.push(mesh);
    }
  }

  private normalizeRings(rings: [number, number][][] | [number, number][]): [number, number][][] {
    if (!Array.isArray(rings) || rings.length === 0) return [];
    const first = rings[0] as unknown;
    if (Array.isArray(first) && first.length >= 2 && typeof first[0] === 'number') {
      return [rings as unknown as [number, number][]];
    }
    return rings as [number, number][][];
  }

  // ---- Public API ----

  setTheme(name: ThemeName): void {
    if (!this.palettes?.themes[name]) return;
    this.themeName = name;
    const theme = this.palettes.themes[name];
    const isDay = name === 'day' || name === 'radarDay';
    const nextPal = buildPaletteArray(theme);
    for (let i = 0; i < 80; i++) {
      this.sharedPalette[i].copy(nextPal[i]);
    }
    this.scene.background = rawColor(theme.fogColorRgba);
    (this.outlinePostMaterial.uniforms as OutlinePostUniforms).uIsDay.value = isDay ? 1.0 : 0.0;

    for (const mat of this.layerMaterials.values()) {
      const u = mat.uniforms as LayerShaderUniforms;
      u.uFogColor.value.copy(rawColor(theme.fogColorRgba));
      u.uFogTint.value.copy(rawColor(theme.fogTintRgba));
      u.uIsDay.value = isDay ? 1.0 : 0.0;
    }
    this.updateInteriorPalette();
  }

  setLayerToggles(next: LayerToggleState): void {
    this.layerToggles = { ...next };
    for (const mat of this.layerMaterials.values()) {
      mat.wireframe = next.wireframe;
    }
    this.interiorMaterial.wireframe = next.wireframe;
    this.regionsGroup.visible = next.countyOutlines;
    this.updateInteriorVisibility();
  }

  setPerspective3D(enabled: boolean): void {
    this.perspective3D = enabled;
    this.flyAnim = null;
    if (!enabled) {
      this.desiredPitch = 0.001;
    } else {
      this.desiredPitch = this.computeAutoPitch(this.desiredDistance);
    }
  }

  setAutoTilt(enabled: boolean): void {
    this.autoTilt = enabled;
    if (enabled && this.perspective3D) {
      this.desiredPitch = this.computeAutoPitch(this.desiredDistance);
    }
  }

  setSunAngle(azimuthDeg: number, elevationDeg: number): void {
    this.sunAzimuth = azimuthDeg;
    this.sunElevation = elevationDeg;
    this.updateSunUniforms();
  }

  private updateSunUniforms(): void {
    const az = (this.sunAzimuth * Math.PI) / 180;
    const el = (this.sunElevation * Math.PI) / 180;
    const dir = new THREE.Vector3(
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      Math.cos(el) * Math.cos(az)
    ).normalize();
    for (const mat of this.layerMaterials.values()) {
      (mat.uniforms as LayerShaderUniforms).uSunDir.value.copy(dir);
    }
  }

  setPois(pois: MapPoi[]): void {
    this.pois = pois;
  }

  setActiveFloor(floor: number): void {
    this.activeFloor = THREE.MathUtils.clamp(Math.round(floor), -1, 14);
    this.updateInteriorVisibility();
  }

  getActiveFloor(): number {
    return this.activeFloor;
  }

  addCustomMarker(pos: [number, number, number]): void {
    this.customMarkers = [...this.customMarkers, pos];
    this.rebuildCustomMarkers();
    this.callbacks.onCustomMarkersChange?.(this.customMarkers);
  }

  clearCustomMarkers(): void {
    this.customMarkers = [];
    this.rebuildCustomMarkers();
    this.callbacks.onCustomMarkersChange?.(this.customMarkers);
  }

  /** The game's Set Destination: a route to the blip or spot under the cursor. */
  setGpsDestinationAtHover(): void {
    const pos = this.hoveredPoi ? this.hoveredPoi.pos : this.hasHoverPos ? this.lastHoverWorld : null;
    if (pos) this.setGpsDestination(pos);
  }

  toggleCustomMarkerAtHover(): void {
    const targetPos = this.hoveredPoi ? this.hoveredPoi.pos : this.hasHoverPos ? this.lastHoverWorld : [this.target.x, 0, this.target.z] as [number, number, number];
    const snapDist = Math.max(this.distance * 0.018, 25);
    const idx = this.customMarkers.findIndex(
      (m) => Math.hypot(m[0] - targetPos[0], m[2] - targetPos[2]) < snapDist
    );
    if (idx >= 0) {
      this.customMarkers = this.customMarkers.filter((_, i) => i !== idx);
    } else {
      this.customMarkers = [...this.customMarkers, [targetPos[0], targetPos[1], targetPos[2]]];
    }
    this.rebuildCustomMarkers();
    this.callbacks.onCustomMarkersChange?.(this.customMarkers);
  }

  private rebuildCustomMarkers(): void {
    while (this.markersGroup.children.length > 0) {
      const ch = this.markersGroup.children.pop()!;
      ch.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }

    for (const pos of this.customMarkers) {
      const g = new THREE.Group();
      const ringGeo = new THREE.RingGeometry(10, 17, 28);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfd8ab4,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(pos[0], Math.max(pos[1], 3) + 2, pos[2]);
      g.add(ring);

      const pinGeo = new THREE.CylinderGeometry(2.5, 6, 56, 12);
      const pinMat = new THREE.MeshBasicMaterial({
        color: 0xfd8ab4,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
      });
      const pin = new THREE.Mesh(pinGeo, pinMat);
      pin.position.set(pos[0], Math.max(pos[1], 3) + 30, pos[2]);
      g.add(pin);

      this.markersGroup.add(g);
    }
  }

  resetNorth(): void {
    this.flyAnim = null;
    this.desiredBearing = 0;
  }

  zoomBy(factor: number): void {
    this.flyAnim = null;
    const minD = this.getMinDistanceForTarget(this.desiredTarget.x, this.desiredTarget.z);
    this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * factor, minD, MAX_DISTANCE);
    if (this.perspective3D && this.autoTilt) {
      this.desiredPitch = this.computeAutoPitch(this.desiredDistance);
    }
  }

  flyTo(x: number, z: number, dist = 3400, pitch?: number, bearing?: number, durationMs = 950): void {
    const minD = this.getMinDistanceForTarget(x, z);
    const clampedDist = THREE.MathUtils.clamp(dist, minD, MAX_DISTANCE);
    const targetPitch =
      pitch !== undefined
        ? pitch
        : this.perspective3D
          ? this.computeAutoPitch(clampedDist)
          : 0.001;
    this.flyAnim = {
      startTime: performance.now(),
      duration: durationMs,
      fromTarget: this.target.clone(),
      toTarget: new THREE.Vector3(x, 0, z),
      fromDist: this.distance,
      toDist: clampedDist,
      fromPitch: this.pitch,
      toPitch: targetPitch,
      fromBearing: this.bearing,
      toBearing: bearing !== undefined ? bearing : this.bearing,
    };
  }

  // ---- GPS Waypoint & Routing ----

  setGpsPoint(worldPos: [number, number, number]): void {
    if (!this.gpsStart || (this.gpsStart && this.gpsEnd)) {
      this.gpsStart = worldPos;
      this.gpsEnd = null;
      this.currentRoute = null;
      this.rebuildGpsVisuals();
      this.callbacks.onRouteChange?.(null, this.gpsStart, null);
    } else {
      this.gpsEnd = worldPos;
      this.currentRoute = this.router.findRoute(this.gpsStart, this.gpsEnd);
      this.rebuildGpsVisuals();
      this.callbacks.onRouteChange?.(this.currentRoute, this.gpsStart, this.gpsEnd);
    }
  }

  setGpsDestination(worldPos: [number, number, number]): void {
    const start: [number, number, number] = this.gpsStart || [this.target.x, 0, this.target.z];
    this.setGpsRouteEndpoints(start, worldPos);
  }

  setGpsRouteEndpoints(start: [number, number, number], end: [number, number, number]): void {
    this.gpsStart = start;
    this.gpsEnd = end;
    this.currentRoute = this.router.findRoute(start, end);
    this.rebuildGpsVisuals();
    this.callbacks.onRouteChange?.(this.currentRoute, this.gpsStart, this.gpsEnd);
  }

  clearGps(): void {
    this.gpsStart = null;
    this.gpsEnd = null;
    this.currentRoute = null;
    this.rebuildGpsVisuals();
    this.callbacks.onRouteChange?.(null, null, null);
  }

  private rebuildGpsVisuals(): void {
    while (this.gpsGroup.children.length > 0) {
      const ch = this.gpsGroup.children.pop()!;
      ch.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }
    this.routeMaterial = null;
    this.waypointPulseRing = null;

    const addBeacon = (pos: [number, number, number], colorHex: number, isDestination: boolean) => {
      const group = new THREE.Group();
      const ringGeo = new THREE.RingGeometry(12, 22, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(pos[0], Math.max(pos[1], 4) + 3, pos[2]);
      ring.renderOrder = 30;
      group.add(ring);
      if (isDestination) {
        this.waypointPulseRing = ring;
      }

      const pillarGeo = new THREE.CylinderGeometry(3.5, 8, 90, 16);
      const pillarMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      });
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(pos[0], Math.max(pos[1], 4) + 48, pos[2]);
      pillar.renderOrder = 30;
      group.add(pillar);

      this.gpsGroup.add(group);
    };

    if (this.gpsStart) addBeacon(this.gpsStart, 0x22e8cd, !this.gpsEnd);
    if (this.gpsEnd) addBeacon(this.gpsEnd, 0x22e8cd, true);

    if (this.currentRoute && this.currentRoute.points.length >= 2) {
      const pts = this.currentRoute.points.map((p) => new THREE.Vector3(p[0], p[1] + 2.5, p[2]));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.25);
      const segments = Math.min(Math.max(pts.length * 2, 64), 2400);
      const radius = THREE.MathUtils.clamp(this.distance * 0.0012, 4.5, 16);
      const tubeGeo = new THREE.TubeGeometry(curve, segments, radius, 6, false);

      this.routeMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColorA: { value: new THREE.Color('#22e8cd') },
          uColorB: { value: new THREE.Color('#26f7db') },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform float uTime;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          void main() {
            float pulse = 0.5 + 0.5 * sin(vUv.x * 80.0 - uTime * 6.0);
            vec3 col = mix(uColorA, uColorB, pulse * 0.55);
            gl_FragColor = vec4(col, 0.96);
          }
        `,
        transparent: true,
        depthTest: false,
      });

      const tube = new THREE.Mesh(tubeGeo, this.routeMaterial);
      tube.renderOrder = 28;
      this.gpsGroup.add(tube);

      // Dashed off-road dots from start/end pins to nearest road node
      this.addOffroadDots(this.gpsStart, this.currentRoute.points[0]);
      this.addOffroadDots(this.gpsEnd, this.currentRoute.points[this.currentRoute.points.length - 1]);
    }
  }

  private addOffroadDots(pin: [number, number, number] | null, roadNode: [number, number, number]): void {
    if (!pin) return;
    const dx = roadNode[0] - pin[0];
    const dz = roadNode[2] - pin[2];
    const dist = Math.hypot(dx, dz);
    if (dist < 10) return;

    const step = 12;
    const count = Math.min(Math.floor(dist / step), 120);
    if (count < 2) return;

    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      positions[i * 3] = pin[0] + dx * t;
      positions[i * 3 + 1] = THREE.MathUtils.lerp(pin[1], roadNode[1], t) + 3.0;
      positions[i * 3 + 2] = pin[2] + dz * t;
    }

    const dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const dotMat = new THREE.PointsMaterial({
      color: 0x22e8cd,
      size: 6,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const dots = new THREE.Points(dotGeo, dotMat);
    dots.renderOrder = 29;
    this.gpsGroup.add(dots);
  }

  // ---- Internal helpers ----

  private getMinDistanceForTarget(x: number, z: number): number {
    const d = Math.hypot(x - KALAGA_CENTER_X, z - KALAGA_CENTER_Z);
    if (d >= KALAGA_OUTER_R) return MIN_DISTANCE;
    const t = THREE.MathUtils.clamp((KALAGA_OUTER_R - d) / (KALAGA_OUTER_R - KALAGA_INNER_R), 0, 1);
    return THREE.MathUtils.lerp(MIN_DISTANCE, KALAGA_MIN_DIST, t * t * (3 - 2 * t));
  }

  private computeNormalizedZoom(dist: number): number {
    const logMin = Math.log(MIN_DISTANCE);
    const logMax = Math.log(MAX_DISTANCE);
    return THREE.MathUtils.clamp((logMax - Math.log(Math.max(dist, MIN_DISTANCE))) / (logMax - logMin), 0, 1);
  }

  private computeAutoPitch(dist: number): number {
    const zNorm = this.computeNormalizedZoom(dist);
    const rawT = THREE.MathUtils.clamp((zNorm - ZOOM_TILT_START) / (ZOOM_TILT_END - ZOOM_TILT_START), 0, 1);
    const smooth = rawT * rawT * (3 - 2 * rawT);
    return THREE.MathUtils.lerp(0.06, INITIAL_TILT_RAD, smooth);
  }

  private computeZoomFactor(dist: number): number {
    const t = this.computeNormalizedZoom(dist);
    return THREE.MathUtils.lerp(0.04, 1.2, t);
  }

  private updateLayerLODs(zoomFactor: number, dt: number): void {
    const targetH = this.perspective3D ? 1.0 : 0.035;
    this.heightScale += (targetH - this.heightScale) * Math.min(1, dt * 8.5);

    const smoothStep = (edge0: number, edge1: number, x: number) => {
      const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const t = this.layerToggles;
    const opacities = this.layerOpacity;
    opacities.length = 0;
    opacities.push(
      t.water ? 1.0 : 0.0,
      t.water ? 1.0 : 0.0,
      t.water ? smoothStep(0.14, 0.28, zoomFactor) : 0.0,
      t.terrain ? 1.0 : 0.0,
      t.terrain && t.lanesAndDetail ? smoothStep(0.45, 0.65, zoomFactor) : 0.0,
      t.highways ? 1.0 : 0.0,
      t.highways ? smoothStep(0.08, 0.22, zoomFactor) : 0.0,
      t.localRoads ? smoothStep(0.24, 0.42, zoomFactor) : 0.0,
      t.lanesAndDetail ? smoothStep(0.58, 0.80, zoomFactor) : 0.0,
      t.highways ? smoothStep(0.16, 0.34, zoomFactor) : 0.0,
      t.highways ? smoothStep(0.12, 0.28, zoomFactor) : 0.0,
      t.localRoads ? smoothStep(0.20, 0.38, zoomFactor) : 0.0,
      t.localRoads ? smoothStep(0.32, 0.52, zoomFactor) : 0.0,
      t.buildings ? smoothStep(0.12, 0.30, zoomFactor) : 0.0,
      t.hdBuildings ? smoothStep(0.42, 0.62, zoomFactor) : 0.0,
      t.buildings ? smoothStep(0.35, 0.55, zoomFactor) : 0.0,
      t.reflections ? smoothStep(0.28, 0.48, zoomFactor) : 0.0,
    );

    const fogStart = Math.max(this.distance * 1.65, 11000);
    const fogEnd = Math.max(this.distance * 4.4, 42000);

    for (const [layerId, mat] of this.layerMaterials.entries()) {
      const op = opacities[layerId] ?? 1.0;
      const u = mat.uniforms as LayerShaderUniforms;
      u.uOpacity.value = op;
      u.uHeightScale.value = this.heightScale;
      u.uFogStart.value = fogStart;
      u.uFogEnd.value = fogEnd;
      const visible = op > 0.008;
      const meshes = this.layerMeshes.get(layerId);
      if (meshes) {
        for (let i = 0; i < meshes.length; i++) {
          meshes[i].visible = visible;
        }
      }
    }

    const intU = this.interiorMaterial.uniforms as InteriorShaderUniforms;
    intU.uHeightScale.value = this.heightScale;
    intU.uOpacity.value = t.interiors ? smoothStep(4400, 3200, this.distance) : 0.0;
  }

  private updateSectorStreaming(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastStreamCheck < 250) return;
    this.lastStreamCheck = now;

    if (this.manifest) {
      const radius = Math.min(Math.max(this.distance * 0.9, 2800), 9500);
      const r2 = radius * radius;
      const candidates: { sector: SectorInfo; d2: number }[] = [];

      for (const s of this.manifest.sectors) {
        if (this.loadedSectors.has(s.file) || this.pendingSectors.has(s.file)) continue;
        const cx = 0.5 * (s.bboxMin[0] + s.bboxMax[0]);
        const cz = 0.5 * (s.bboxMin[2] + s.bboxMax[2]);
        const dx = cx - this.target.x;
        const dz = cz - this.target.z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= r2) {
          candidates.push({ sector: s, d2 });
        }
      }

      if (candidates.length > 0) {
        // Sectors in view first, then by distance.
        this.benchMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
        this.benchFrustum.setFromProjectionMatrix(this.benchMat);
        for (const c of candidates) {
          this.benchBox.min.fromArray(c.sector.bboxMin);
          this.benchBox.max.fromArray(c.sector.bboxMax);
          if (!this.benchFrustum.intersectsBox(this.benchBox)) c.d2 += 1e12;
        }
        // Until the starting view is complete, nothing outside it competes for bandwidth or upload.
        if (!this.marked.has('atlas:view-complete')) {
          for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].d2 >= 1e12) candidates.splice(i, 1);
        }
        candidates.sort((a, b) => a.d2 - b.d2);
        for (const c of candidates) {
          this.pendingSectors.add(c.sector.file);
          this.sectorQueue.push(c.sector);
        }
        this.pumpSectorQueue();
      }
    }

    this.updateInteriorStreaming();
  }

  // Benchmark marks (scripts/bench): a mark is set at the start of the frame after the one that drew
  // the state it names, i.e. once that frame has been submitted for presentation.
  private marked = new Set<string>();
  private benchFrustum = new THREE.Frustum();
  private benchBox = new THREE.Box3();
  private benchMat = new THREE.Matrix4();
  // True when every sector intersecting the current view frustum is loaded.
  private viewSectorsLoaded(): boolean {
    this.benchMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.benchFrustum.setFromProjectionMatrix(this.benchMat);
    for (const s of this.manifest.sectors) {
      if (this.loadedSectors.has(s.file)) continue;
      this.benchBox.min.fromArray(s.bboxMin);
      this.benchBox.max.fromArray(s.bboxMax);
      if (this.benchFrustum.intersectsBox(this.benchBox)) return false;
    }
    return true;
  }
  private marksDrawn: string[] = [];
  private marksQueued: string[] = [];
  private markOnce(name: string): void {
    if (this.marked.has(name)) return;
    this.marked.add(name);
    this.marksQueued.push(name);
  }

  /**
   * Benchmark mark 'atlas:gpu-complete': set once the GPU has executed every command issued so far
   * (a fence, polled without blocking). The frame-based marks only say a frame was issued; this one
   * includes the GPU work behind it, draw-time shader compiles included.
   */
  private markGpuDone(then: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!f) return then();
    gl.flush();
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      if (gl.getSyncParameter(f, gl.SYNC_STATUS) === gl.SIGNALED) {
        performance.mark('atlas:gpu-complete');
        gl.deleteSync(f);
        ch.port1.close();
        if (!this.disposed) then();
      } else ch.port2.postMessage(0);
    };
    ch.port2.postMessage(0);
  }

  private metaSwap: THREE.Mesh[] = [];
  private metaOrig: THREE.Material[] = [];

  /** Draws the scene again into the meta target, each mesh with its meta twin (see metaTwinOf). */
  private renderMetaPass(): void {
    const meshes = this.metaSwap;
    const orig = this.metaOrig;
    beginMetaPass();
    this.scene.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      meshes.push(m);
      orig.push(m.material);
      m.material = metaTwinOf(m.material);
    });
    this.renderer.setRenderTarget(this.mrtTarget.meta);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.scene, this.camera);
    for (let i = 0; i < meshes.length; i++) meshes[i].material = orig[i];
    meshes.length = 0;
    orig.length = 0;
  }

  private uploadScene = new THREE.Scene();

  /** Sends these groups' buffers to the GPU now (see getUploadMaterial). */
  private preupload(groups: ParsedLayerGroup[]): void {
    if (this.disposed || groups.length === 0) return;
    const mat = getUploadMaterial();
    for (const g of groups) {
      const m = new THREE.Mesh(g.geometry, mat);
      m.frustumCulled = false;
      this.uploadScene.add(m);
    }
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.uploadScene, this.camera);
    this.uploadScene.clear();
  }

  private addNextSector(): void {
    // While the starting view loads nobody is moving the map, so every arrived sector goes in now;
    // after that, one per frame keeps navigation smooth.
    const batch = this.marked.has('atlas:view-complete') ? 1 : this.sectorAdds.length;
    for (let i = 0; i < Math.max(batch, 1); i++) this.addOneSector();
    if (this.marked.has('atlas:view-complete') && this.activeFetches === 0 && this.sectorQueue.length === 0 && this.sectorAdds.length === 0) {
      this.markOnce('atlas:sectors-settled');
    }
  }

  private addOneSector(): void {
    const next = this.sectorAdds.shift();
    if (next) {
      const { sector, groups } = next;
      this.addGroupsToScene(groups, `s_${sector.sx}_${sector.sz}`);
      this.loadedSectors.add(sector.file);
      this.pendingSectors.delete(sector.file);
      this.callbacks.onSectorsLoaded?.(this.loadedSectors.size, this.manifest.sectors.length);
    }
  }

  private pumpSectorQueue(): void {
    while (this.activeFetches < this.maxConcurrentFetches && this.sectorQueue.length > 0) {
      const sector = this.sectorQueue.shift()!;
      this.activeFetches++;
      fetchLmap(`/data/${sector.file}`)
        .then((groups) => {
          if (this.disposed) return;
          this.preupload(groups);
          this.sectorAdds.push({ sector, groups });
        })
        .catch(() => {
          this.pendingSectors.delete(sector.file);
        })
        .finally(() => {
          this.activeFetches--;
          if (!this.disposed) this.pumpSectorQueue();
        });
    }
  }

  private updateInteriorStreaming(): void {
    if (!this.interiorsManifest || !this.layerToggles.interiors || this.distance > 4200) {
      this.updateNearbyFloors();
      return;
    }

    const r2 = 2800 * 2800;
    for (const s of this.interiorsManifest.sectors) {
      if (this.loadedInteriorSectors.has(s.file) || this.pendingInteriorSectors.has(s.file)) continue;
      const cx = 0.5 * (s.bboxMin[0] + s.bboxMax[0]);
      const cz = 0.5 * (s.bboxMin[2] + s.bboxMax[2]);
      const dx = cx - this.target.x;
      const dz = cz - this.target.z;
      if (dx * dx + dz * dz <= r2) {
        this.pendingInteriorSectors.add(s.file);
        fetchLmap(`/data/${s.file}`)
          .then((groups) => {
            if (this.disposed) return;
            for (const g of groups) {
              const floor = g.layerId >= 90 ? g.layerId - 102 : g.layerId;
              const mesh = new THREE.Mesh(g.geometry, this.interiorMaterial);
              mesh.name = `int_${s.sx}_${s.sz}_f${floor}`;
              mesh.frustumCulled = true;
              mesh.renderOrder = 17;
              this.scene.add(mesh);
              this.interiorSectorMeshes.push({ sector: s, floor, mesh });
            }
            this.loadedInteriorSectors.add(s.file);
            this.pendingInteriorSectors.delete(s.file);
            this.updateInteriorVisibility();
            this.updateNearbyFloors();
          })
          .catch(() => {
            this.pendingInteriorSectors.delete(s.file);
          });
      }
    }
    this.updateNearbyFloors();
  }

  private updateInteriorVisibility(): void {
    const show = this.layerToggles.interiors && this.distance < 4500;
    for (const item of this.interiorSectorMeshes) {
      item.mesh.visible = show && item.floor === this.activeFloor;
    }
  }

  private updateNearbyFloors(): void {
    if (!this.interiorsManifest || !this.layerToggles.interiors || this.distance > 4200) {
      if (this.nearbyFloorsKey !== '') {
        this.nearbyFloorsKey = '';
        this.callbacks.onNearbyFloorsChange?.([]);
      }
      return;
    }
    const r2 = 2200 * 2200;
    const floorSet = new Set<number>();
    for (const s of this.interiorsManifest.sectors) {
      const cx = 0.5 * (s.bboxMin[0] + s.bboxMax[0]);
      const cz = 0.5 * (s.bboxMin[2] + s.bboxMax[2]);
      const dx = cx - this.target.x;
      const dz = cz - this.target.z;
      if (dx * dx + dz * dz <= r2) {
        for (const f of s.floors) floorSet.add(f);
      }
    }
    const floors = Array.from(floorSet).sort((a, b) => b - a);
    const key = floors.join(',');
    if (key !== this.nearbyFloorsKey) {
      this.nearbyFloorsKey = key;
      this.callbacks.onNearbyFloorsChange?.(floors);
    }
  }

  private updateCameraPosition(): void {
    const sinP = Math.sin(this.pitch);
    const cosP = Math.cos(this.pitch);
    const sinB = Math.sin(this.bearing);
    const cosB = Math.cos(this.bearing);

    const offsetX = this.distance * sinP * sinB;
    const offsetY = Math.max(this.distance * cosP, 20);
    const offsetZ = this.distance * sinP * cosB;

    this.camera.position.set(
      this.target.x + offsetX,
      this.target.y + offsetY,
      this.target.z + offsetZ
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);
    if (this.marksDrawn.length) {
      for (const m of this.marksDrawn) performance.mark(m);
      this.marksDrawn.length = 0;
    }

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    this.applyKeyboardControls(dt);

    if (this.flyAnim) {
      const p = Math.min((performance.now() - this.flyAnim.startTime) / this.flyAnim.duration, 1);
      const ease = 1 - Math.pow(1 - p, 4);
      this.target.lerpVectors(this.flyAnim.fromTarget, this.flyAnim.toTarget, ease);
      this.desiredTarget.copy(this.target);
      this.distance = THREE.MathUtils.lerp(this.flyAnim.fromDist, this.flyAnim.toDist, ease);
      this.desiredDistance = this.distance;
      this.pitch = THREE.MathUtils.lerp(this.flyAnim.fromPitch, this.flyAnim.toPitch, ease);
      this.desiredPitch = this.pitch;
      this.bearing = THREE.MathUtils.lerp(this.flyAnim.fromBearing, this.flyAnim.toBearing, ease);
      this.desiredBearing = this.bearing;
      if (p >= 1) this.flyAnim = null;
    } else {
      const damp = 1 - Math.exp(-11.5 * dt);
      this.target.lerp(this.desiredTarget, damp);
      this.distance += (this.desiredDistance - this.distance) * damp;
      this.pitch += (this.desiredPitch - this.pitch) * damp;
      this.bearing += (this.desiredBearing - this.bearing) * damp;
    }

    // Clamp target within Leonida world bounds
    this.target.x = THREE.MathUtils.clamp(this.target.x, -13500, 6500);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -12500, 10500);
    this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x, -13500, 6500);
    this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z, -12500, 10500);

    this.updateCameraPosition();

    // Update water, GPS route, and 800ms waypoint pulse
    for (let lid = 0; lid <= 2; lid++) {
      const m = this.layerMaterials.get(lid);
      if (m) (m.uniforms as LayerShaderUniforms).uTime.value = elapsed;
    }
    if (this.routeMaterial) {
      this.routeMaterial.uniforms.uTime.value = elapsed;
    }
    if (this.waypointPulseRing) {
      const pulse800 = 0.5 + 0.5 * Math.sin((elapsed * 1000 / 800) * Math.PI * 2);
      const s = 0.9 + 0.45 * pulse800;
      this.waypointPulseRing.scale.set(s, 1, s);
      (this.waypointPulseRing.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * (1 - pulse800);
    }

    // Scale 3D cursor reticle with distance
    if (this.reticleGroup.visible) {
      const rs = THREE.MathUtils.clamp(this.distance * 0.0022, 0.8, 30);
      this.reticleGroup.scale.set(rs, 1, rs);
    }

    const zoomFactor = this.computeZoomFactor(this.distance);
    this.updateLayerLODs(zoomFactor, dt);
    this.updateSectorStreaming();
    this.addNextSector();

    // Pass 1: Render 3D world + interiors into MRT G-Buffer (Color + Meta + Depth)
    this.renderer.setRenderTarget(this.mrtTarget.color);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.scene, this.camera);
    this.renderMetaPass();

    // Pass 2: Composite MRT through PS_OutlinesRender to screen, then render overlays cleanly
    this.renderer.setRenderTarget(null);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.postScene, this.postCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.overlayScene, this.camera);
    this.markOnce('atlas:first-frame');
    if (!this.marked.has('atlas:view-complete') && this.marked.has('atlas:ready') && this.viewSectorsLoaded()) {
      this.markOnce('atlas:view-complete');
      // The UI mounts once the GPU has finished the map: its first raster runs on the same GPU
      // thread and would otherwise get ahead of the map's first frame.
      this.markGpuDone(() => this.callbacks.onViewComplete?.());
      this.updateSectorStreaming(true); // now the sectors around the view
    }
    this.marksDrawn.push(...this.marksQueued);
    this.marksQueued.length = 0;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.callbacks.onFrameLabels?.(this.camera, w, h, zoomFactor);
    this.callbacks.onFrameBlips?.(this.camera, w, h, zoomFactor);
    const ls = this.lastSnap;
    if (
      !ls || ls.targetX !== this.target.x || ls.targetZ !== this.target.z || ls.distance !== this.distance ||
      ls.pitch !== this.pitch || ls.bearing !== this.bearing
    ) {
      this.lastSnap = {
        targetX: this.target.x,
        targetZ: this.target.z,
        distance: this.distance,
        pitch: this.pitch,
        bearing: this.bearing,
        zoomFactor,
      };
      this.callbacks.onCameraMove?.(this.lastSnap);
    }
  };

  private applyKeyboardControls(dt: number): void {
    if (this.keysPressed.size === 0) return;
    const panSpeed = this.distance * 0.55 * dt;
    const forward = this.kbForward.set(-Math.sin(this.bearing), 0, -Math.cos(this.bearing));
    const right = this.kbRight.set(Math.cos(this.bearing), 0, -Math.sin(this.bearing));

    let moved = false;
    if (this.keysPressed.has('KeyW') || this.keysPressed.has('ArrowUp')) {
      this.desiredTarget.addScaledVector(forward, panSpeed);
      moved = true;
    }
    if (this.keysPressed.has('KeyS') || this.keysPressed.has('ArrowDown')) {
      this.desiredTarget.addScaledVector(forward, -panSpeed);
      moved = true;
    }
    if (this.keysPressed.has('KeyD') || this.keysPressed.has('ArrowRight')) {
      this.desiredTarget.addScaledVector(right, panSpeed);
      moved = true;
    }
    if (this.keysPressed.has('KeyA') || this.keysPressed.has('ArrowLeft')) {
      this.desiredTarget.addScaledVector(right, -panSpeed);
      moved = true;
    }
    if (this.keysPressed.has('KeyQ')) {
      this.desiredBearing -= 1.35 * dt;
      moved = true;
    }
    if (this.keysPressed.has('KeyE')) {
      this.desiredBearing += 1.35 * dt;
      moved = true;
    }
    if (moved) this.flyAnim = null;
  }

  private raycastGround(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, out);
  }

  private findSnappedPoi(clientX: number, clientY: number): MapPoi | null {
    if (!this.layerToggles.blips || this.pois.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const w = rect.width;
    const h = rect.height;
    const v = new THREE.Vector3();

    let bestPoi: MapPoi | null = null;
    let bestDistSq = POI_SNAP_RADIUS_PX * POI_SNAP_RADIUS_PX;

    for (let i = 0; i < this.pois.length; i++) {
      const poi = this.pois[i];
      v.set(poi.pos[0], poi.pos[1], poi.pos[2]).project(this.camera);
      if (v.z > 1 || v.z < -1) continue;
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      const dx = sx - px;
      const dy = sy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestPoi = poi;
      }
    }
    return bestPoi;
  }

  private findCountyAt(x: number, z: number): string | null {
    if (!this.regions?.counties) return null;
    for (const c of this.regions.counties) {
      const [minX, minZ, maxX, maxZ] = c.bbox;
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
      if (this.pointInRings(x, z, c.rings)) return c.name;
    }
    return null;
  }

  private pointInRings(x: number, z: number, rings: [number, number][][] | [number, number][]): boolean {
    const normRings = this.normalizeRings(rings);
    let inside = false;
    for (const ring of normRings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0];
        const zi = ring[i][1];
        const xj = ring[j][0];
        const zj = ring[j][1];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
          inside = !inside;
        }
      }
    }
    return inside;
  }

  private updateCountyHighlight(name: string | null): void {
    if (name === this.hoveredCounty) return;
    this.hoveredCounty = name;
    for (const item of this.countyLines) {
      const isHovered = item.name === name;
      item.mat.color.setHex(isHovered ? 0xfd8ab4 : 0x8b9ec9);
      item.mat.opacity = isHovered ? 0.9 : 0.42;
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('contextmenu', this.onContextMenu);
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.flyAnim = null;
    this.isDragging = true;
    this.dragButton = e.button;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) {
      const hit = this.raycastGround(e.clientX, e.clientY);
      const snappedPoi = this.findSnappedPoi(e.clientX, e.clientY);

      if (snappedPoi !== this.hoveredPoi) {
        this.hoveredPoi = snappedPoi;
        this.callbacks.onHoveredPoiChange?.(snappedPoi);
      }

      if (hit) {
        this.hasHoverPos = true;
        this.lastHoverWorld = [hit.x, hit.y, hit.z];
        const reticlePos = snappedPoi ? snappedPoi.pos : this.lastHoverWorld;
        this.reticleGroup.position.set(reticlePos[0], Math.max(reticlePos[1], 3) + 2, reticlePos[2]);
        // The game's 3D map cursor art isn't in the UI data (map_cursor hides the crosshair in 3D),
        // so no reticle is drawn rather than an invented one.
        this.reticleGroup.visible = false;

        const county = this.findCountyAt(hit.x, hit.z);
        this.updateCountyHighlight(county);

        let nearestLabel: string | undefined;
        let bestD2 = 1800 * 1800;
        for (const l of this.labels) {
          const dx = l.pos[0] - hit.x;
          const dz = l.pos[2] - hit.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            nearestLabel = l.name;
          }
        }
        this.callbacks.onHover?.({
          worldPos: [hit.x, hit.y, hit.z],
          ragePos: [hit.x, -hit.z, hit.y],
          nearestLabel,
          hoveredPoi: snappedPoi,
          hoveredCounty: county,
        });
      }
      return;
    }

    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };

    const isRotate = this.dragButton === 2 || e.ctrlKey || e.metaKey;
    if (isRotate) {
      this.desiredBearing -= dx * 0.0055;
      if (this.perspective3D) {
        this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch - dy * 0.0045, 0.02, MAX_TILT_RAD);
      }
    } else {
      const scale = (this.distance * 0.00068) / Math.max(Math.cos(this.pitch), 0.35);
      const cosB = Math.cos(this.bearing);
      const sinB = Math.sin(this.bearing);
      this.desiredTarget.x -= (dx * cosB + dy * sinB) * scale;
      this.desiredTarget.z -= (-dx * sinB + dy * cosB) * scale;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (moved < 5 && this.dragButton === 0) {
      const hit = this.raycastGround(e.clientX, e.clientY);
      if (hit) {
        const pt: [number, number, number] = this.hoveredPoi
          ? this.hoveredPoi.pos
          : [hit.x, hit.y, hit.z];
        this.callbacks.onMapClick?.(pt, e.shiftKey);
      }
    }
    this.syncHashCamera();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.flyAnim = null;

    const beforeHit = this.raycastGround(e.clientX, e.clientY);
    // The game zooms in fixed steps (gameZoom.ts); one wheel notch (or 100 px of trackpad) is one step.
    this.wheelAccum += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const steps = Math.trunc(this.wheelAccum / 100);
    if (steps === 0) return;
    this.wheelAccum -= steps * 100;
    const minD = this.getMinDistanceForTarget(this.desiredTarget.x, this.desiredTarget.z);
    const nextDist = THREE.MathUtils.clamp(steppedDistance(this.desiredDistance, steps), minD, MAX_DISTANCE);
    const ratio = nextDist / this.desiredDistance;
    this.desiredDistance = nextDist;

    if (beforeHit && ratio !== 1) {
      this.desiredTarget.x = beforeHit.x + (this.desiredTarget.x - beforeHit.x) * ratio;
      this.desiredTarget.z = beforeHit.z + (this.desiredTarget.z - beforeHit.z) * ratio;
    }

    if (this.perspective3D && this.autoTilt) {
      this.desiredPitch = this.computeAutoPitch(this.desiredDistance);
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.keysPressed.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysPressed.delete(e.code);
  };

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const rw = Math.max(1, Math.floor(w * dpr));
    const rh = Math.max(1, Math.floor(h * dpr));

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.mrtTarget.setSize(rw, rh);
    setOutlineTargetSize(this.outlinePostMaterial, rw, rh);
  };

  private parseHashCamera(): void {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const params = new URLSearchParams(hash);
    const x = parseFloat(params.get('x') || '');
    const z = parseFloat(params.get('z') || '');
    const d = parseFloat(params.get('d') || '');
    const p = parseFloat(params.get('p') || '');
    const b = parseFloat(params.get('b') || '');
    if (!Number.isNaN(x) && !Number.isNaN(z)) {
      this.target.set(x, 0, z);
      this.desiredTarget.set(x, 0, z);
    }
    if (!Number.isNaN(d)) {
      const minD = this.getMinDistanceForTarget(this.target.x, this.target.z);
      this.distance = THREE.MathUtils.clamp(d, minD, MAX_DISTANCE);
      this.desiredDistance = this.distance;
    }
    if (!Number.isNaN(p)) {
      this.pitch = THREE.MathUtils.clamp(p, 0.001, MAX_TILT_RAD);
      this.desiredPitch = this.pitch;
    }
    if (!Number.isNaN(b)) {
      this.bearing = b;
      this.desiredBearing = b;
    }
  }

  private syncHashCamera(): void {
    const hash = `#x=${Math.round(this.desiredTarget.x)}&z=${Math.round(this.desiredTarget.z)}&d=${Math.round(this.desiredDistance)}&p=${this.desiredPitch.toFixed(2)}&b=${this.desiredBearing.toFixed(2)}`;
    window.history.replaceState(null, '', hash);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);

    this.mrtTarget.dispose();
    this.outlinePostMaterial.dispose();
    this.interiorMaterial.dispose();
    for (const mat of this.layerMaterials.values()) {
      mat.dispose();
    }
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
