import * as THREE from 'three';
import type {
  CameraSnapshot,
  HoverInfo,
  LayerToggleState,
  ManifestData,
  MapLabel,
  PalettesData,
  RouteResult,
  SectorInfo,
  ThemeName,
} from '../types/map';
import { buildPaletteArray, createLayerMaterial, type LayerShaderUniforms } from './shaders';
import { fetchLmap, type ParsedLayerGroup } from './TileLoader';
import { RoadRouter } from './Router';

export interface EngineCallbacks {
  onLoadingProgress?: (status: string, progress: number) => void;
  onReady?: (stats: { overviewTris: number; totalSectors: number; roadsReady: boolean }) => void;
  onCameraMove?: (snap: CameraSnapshot) => void;
  onHover?: (info: HoverInfo | null) => void;
  onMapClick?: (worldPos: [number, number, number], isShift: boolean) => void;
  onRouteChange?: (route: RouteResult | null, start: [number, number, number] | null, end: [number, number, number] | null) => void;
  onSectorsLoaded?: (loaded: number, total: number) => void;
  onFrameLabels?: (camera: THREE.PerspectiveCamera, width: number, height: number, zoomFactor: number) => void;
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
  wireframe: false,
};

export class MapEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private callbacks: EngineCallbacks;

  private palettes!: PalettesData;
  private manifest!: ManifestData;
  private labels: MapLabel[] = [];
  private router = new RoadRouter();

  private themeName: ThemeName = 'night';
  private sharedPalette: THREE.Vector3[] = [];
  private layerMaterials = new Map<number, THREE.ShaderMaterial>();
  private layerMeshes = new Map<number, THREE.Mesh[]>();
  private layerToggles: LayerToggleState = { ...DEFAULT_LAYERS };

  // Spatial sector streaming state
  private loadedSectors = new Set<string>();
  private pendingSectors = new Set<string>();
  private sectorQueue: SectorInfo[] = [];
  private activeFetches = 0;
  private readonly maxConcurrentFetches = 4;

  // Camera state (smoothly damped)
  private target = new THREE.Vector3(-900, 0, -500); // Vice City center
  private desiredTarget = new THREE.Vector3(-900, 0, -500);
  private distance = 6800;
  private desiredDistance = 6800;
  private pitch = 0.62; // radians from straight down (0 = 2D, 1.08 = deep 3D)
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
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // GPS route & waypoint visuals
  private gpsGroup = new THREE.Group();
  private gpsStart: [number, number, number] | null = null;
  private gpsEnd: [number, number, number] | null = null;
  private routeMaterial: THREE.ShaderMaterial | null = null;
  private currentRoute: RouteResult | null = null;

  // Sun angle (degrees azimuth)
  private sunAzimuth = 42;
  private sunElevation = 52;

  private rafId = 0;
  private clock = new THREE.Clock();
  private disposed = false;
  private lastStreamCheck = 0;

  constructor(container: HTMLElement, callbacks: EngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#060514');
    this.scene.add(this.gpsGroup);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(44, w / h, 4, 95000);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.bindEvents();
  }

  async init(): Promise<{ manifest: ManifestData; palettes: PalettesData; labels: MapLabel[] }> {
    this.callbacks.onLoadingProgress?.('Loading Leonida metadata & palettes...', 10);

    const [palRes, manRes, labRes] = await Promise.all([
      fetch('/data/palettes.json'),
      fetch('/data/manifest.json'),
      fetch('/data/labels.json'),
    ]);
    if (!palRes.ok || !manRes.ok || !labRes.ok) {
      throw new Error('Map data missing in public/data/. Run `npm run extract` first.');
    }

    this.palettes = await palRes.json();
    this.manifest = await manRes.json();
    const labJson = await labRes.json();
    this.labels = labJson.labels || [];

    this.initMaterials();
    this.parseHashCamera();

    // 1. Load overview.lmap (full Leonida landmass, ocean, shallows, interstates, highways)
    this.callbacks.onLoadingProgress?.('Streaming 3D terrain & ocean geometry...', 35);
    const overviewGroups = await fetchLmap(`/data/${this.manifest.overview.file}`);
    this.addGroupsToScene(overviewGroups, 'overview');

    // Start render loop IMMEDIATELY so user sees Leonida right away!
    this.clock.start();
    this.animate();

    // 2. Load buildings.lmap (all 3D buildings across Leonida) right behind overview
    this.callbacks.onLoadingProgress?.('Streaming 3D city skylines...', 72);
    if (this.manifest.buildings) {
      const bldgGroups = await fetchLmap(`/data/${this.manifest.buildings.file}`);
      this.addGroupsToScene(bldgGroups, 'buildings');
    }

    // 3. Load road graph in background (non-blocking)
    this.callbacks.onLoadingProgress?.('Loading GPS road network...', 90);
    const roadsReady = await this.router.load('/data/roads.bin');

    this.callbacks.onLoadingProgress?.('Ready', 100);
    this.callbacks.onReady?.({
      overviewTris: this.manifest.overview.triangles + (this.manifest.buildings?.triangles || 0),
      totalSectors: this.manifest.sectors.length,
      roadsReady,
    });

    // Kick off initial detail sector streaming near current camera
    this.updateSectorStreaming(true);

    return { manifest: this.manifest, palettes: this.palettes, labels: this.labels };
  }

  private initMaterials(): void {
    const theme = this.palettes.themes[this.themeName];
    this.sharedPalette = buildPaletteArray(theme);
    this.scene.background = new THREE.Color(theme.fogColor);
    const isDay = this.themeName === 'day' || this.themeName === 'radarDay';

    for (const [, def] of Object.entries(this.manifest.layers)) {
      const mat = createLayerMaterial(def.id, def.paletteRow, this.sharedPalette, theme, isDay);
      this.layerMaterials.set(def.id, mat);
      this.layerMeshes.set(def.id, []);
    }
    this.updateSunUniforms();
  }

  private addGroupsToScene(groups: ParsedLayerGroup[], tag: string): void {
    for (const g of groups) {
      const mat = this.layerMaterials.get(g.layerId);
      if (!mat) continue;
      const mesh = new THREE.Mesh(g.geometry, mat);
      mesh.name = `${tag}_layer_${g.layerId}`;
      mesh.frustumCulled = true;
      // Deterministic render order matching GTA VI's layer stack
      mesh.renderOrder = g.layerId;
      this.scene.add(mesh);
      this.layerMeshes.get(g.layerId)?.push(mesh);
    }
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
    this.scene.background = new THREE.Color(theme.fogColor);
    for (const mat of this.layerMaterials.values()) {
      const u = mat.uniforms as LayerShaderUniforms;
      u.uFogColor.value.set(theme.fogColor);
      u.uFogTint.value.set(theme.fogTint);
      u.uIsDay.value = isDay ? 1.0 : 0.0;
    }
  }

  setLayerToggles(next: LayerToggleState): void {
    this.layerToggles = { ...next };
    for (const mat of this.layerMaterials.values()) {
      mat.wireframe = next.wireframe;
    }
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

  resetNorth(): void {
    this.flyAnim = null;
    this.desiredBearing = 0;
  }

  zoomBy(factor: number): void {
    this.flyAnim = null;
    this.desiredDistance = THREE.MathUtils.clamp(this.desiredDistance * factor, 180, 26000);
    if (this.perspective3D && this.autoTilt) {
      this.desiredPitch = this.computeAutoPitch(this.desiredDistance);
    }
  }

  flyTo(x: number, z: number, dist = 1600, pitch?: number, bearing?: number, durationMs = 950): void {
    const targetPitch =
      pitch !== undefined
        ? pitch
        : this.perspective3D
          ? this.computeAutoPitch(dist)
          : 0.001;
    this.flyAnim = {
      startTime: performance.now(),
      duration: durationMs,
      fromTarget: this.target.clone(),
      toTarget: new THREE.Vector3(x, 0, z),
      fromDist: this.distance,
      toDist: THREE.MathUtils.clamp(dist, 220, 24000),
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
      if (ch instanceof THREE.Mesh) {
        ch.geometry.dispose();
        if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
        else ch.material.dispose();
      }
    }
    this.routeMaterial = null;

    const addBeacon = (pos: [number, number, number], colorHex: number) => {
      const group = new THREE.Group();
      const ringGeo = new THREE.RingGeometry(12, 22, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(pos[0], Math.max(pos[1], 4) + 3, pos[2]);
      ring.renderOrder = 30;
      group.add(ring);

      const pillarGeo = new THREE.CylinderGeometry(3.5, 8, 90, 16);
      const pillarMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.72 });
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(pos[0], Math.max(pos[1], 4) + 48, pos[2]);
      pillar.renderOrder = 30;
      group.add(pillar);

      this.gpsGroup.add(group);
    };

    if (this.gpsStart) addBeacon(this.gpsStart, 0x22e3c8); // Vice Mint start
    if (this.gpsEnd) addBeacon(this.gpsEnd, 0xff4fa3);     // Vice Neon Pink destination

    if (this.currentRoute && this.currentRoute.points.length >= 2) {
      const pts = this.currentRoute.points.map((p) => new THREE.Vector3(p[0], p[1] + 2.5, p[2]));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.25);
      const segments = Math.min(Math.max(pts.length * 2, 64), 2400);
      const radius = THREE.MathUtils.clamp(this.distance * 0.0022, 4.5, 16);
      const tubeGeo = new THREE.TubeGeometry(curve, segments, radius, 6, false);

      this.routeMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uColorA: { value: new THREE.Color('#ff4fa3') },
          uColorB: { value: new THREE.Color('#ffd166') },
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
            vec3 col = mix(uColorA, uColorB, pulse * 0.65);
            gl_FragColor = vec4(col, 0.96);
          }
        `,
        transparent: true,
        depthTest: false,
      });

      const tube = new THREE.Mesh(tubeGeo, this.routeMaterial);
      tube.renderOrder = 28;
      this.gpsGroup.add(tube);
    }
  }

  // ---- Internal helpers ----

  private computeAutoPitch(dist: number): number {
    // Signature GTA VI map curve: top-down at state altitude, smooth 3D tilt when zooming in!
    const t = THREE.MathUtils.clamp(1.0 - (dist - 550) / 13500, 0, 1);
    const smooth = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(0.14, 0.94, smooth);
  }

  private computeZoomFactor(dist: number): number {
    // Maps camera distance (26000m .. 250m) to GTA VI's PSO zoom scale (~0.01 .. 0.35)
    return THREE.MathUtils.clamp(210.0 / Math.max(dist, 220), 0.008, 0.45);
  }

  private updateLayerLODs(zoomFactor: number, dt: number): void {
    const targetH = this.perspective3D ? 1.0 : 0.035;
    this.heightScale += (targetH - this.heightScale) * Math.min(1, dt * 8.5);

    const smoothStep = (edge0: number, edge1: number, x: number) => {
      const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const t = this.layerToggles;
    // Per-layer zoom opacity matching data.rpf@1c2fb000 thresholds
    const opacities: Record<number, number> = {
      0: t.water ? 1.0 : 0.0,
      1: t.water ? 1.0 : 0.0,
      2: t.water ? smoothStep(0.025, 0.055, zoomFactor) : 0.0,
      3: t.terrain ? 1.0 : 0.0,
      4: t.terrain && t.lanesAndDetail ? smoothStep(0.06, 0.12, zoomFactor) : 0.0,
      5: t.highways ? 1.0 : 0.0,
      6: t.highways ? smoothStep(0.012, 0.030, zoomFactor) : 0.0,
      7: t.localRoads ? smoothStep(0.028, 0.062, zoomFactor) : 0.0,
      8: t.lanesAndDetail ? smoothStep(0.085, 0.145, zoomFactor) : 0.0,
      9: t.highways ? smoothStep(0.020, 0.045, zoomFactor) : 0.0,
      10: t.highways ? smoothStep(0.015, 0.038, zoomFactor) : 0.0,
      11: t.localRoads ? smoothStep(0.022, 0.050, zoomFactor) : 0.0,
      12: t.localRoads ? smoothStep(0.040, 0.080, zoomFactor) : 0.0,
      13: t.buildings ? smoothStep(0.015, 0.038, zoomFactor) : 0.0,
      14: t.hdBuildings ? smoothStep(0.048, 0.095, zoomFactor) : 0.0,
      15: t.buildings ? smoothStep(0.045, 0.085, zoomFactor) : 0.0,
      16: t.reflections ? smoothStep(0.035, 0.075, zoomFactor) : 0.0,
    };

    const fogStart = Math.max(this.distance * 1.65, 6000);
    const fogEnd = Math.max(this.distance * 4.4, 24000);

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
  }

  private updateSectorStreaming(force = false): void {
    if (!this.manifest) return;
    const now = performance.now();
    if (!force && now - this.lastStreamCheck < 250) return;
    this.lastStreamCheck = now;

    // Stream detail sectors whenever zoomed in below 10,500m (or preload Vice City core on startup)
    const radius = Math.min(Math.max(this.distance * 1.45, 2800), 9500);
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

    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.d2 - b.d2);
    for (const c of candidates) {
      this.pendingSectors.add(c.sector.file);
      this.sectorQueue.push(c.sector);
    }
    this.pumpSectorQueue();
  }

  private pumpSectorQueue(): void {
    while (this.activeFetches < this.maxConcurrentFetches && this.sectorQueue.length > 0) {
      const sector = this.sectorQueue.shift()!;
      this.activeFetches++;
      fetchLmap(`/data/${sector.file}`)
        .then((groups) => {
          if (this.disposed) return;
          this.addGroupsToScene(groups, `s_${sector.sx}_${sector.sz}`);
          this.loadedSectors.add(sector.file);
          this.pendingSectors.delete(sector.file);
          this.callbacks.onSectorsLoaded?.(this.loadedSectors.size, this.manifest.sectors.length);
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

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // Keyboard smooth panning & rotation
    this.applyKeyboardControls(dt);

    if (this.flyAnim) {
      const p = Math.min((performance.now() - this.flyAnim.startTime) / this.flyAnim.duration, 1);
      // Quintic ease-out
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

    // Update water & GPS route animation timers
    for (const lid of [0, 1, 2]) {
      const m = this.layerMaterials.get(lid);
      if (m) (m.uniforms as LayerShaderUniforms).uTime.value = elapsed;
    }
    if (this.routeMaterial) {
      this.routeMaterial.uniforms.uTime.value = elapsed;
    }

    const zoomFactor = this.computeZoomFactor(this.distance);
    this.updateLayerLODs(zoomFactor, dt);
    this.updateSectorStreaming();

    this.renderer.render(this.scene, this.camera);

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.callbacks.onFrameLabels?.(this.camera, w, h, zoomFactor);
    this.callbacks.onCameraMove?.({
      targetX: this.target.x,
      targetZ: this.target.z,
      distance: this.distance,
      pitch: this.pitch,
      bearing: this.bearing,
      zoomFactor,
    });
  };

  private applyKeyboardControls(dt: number): void {
    if (this.keysPressed.size === 0) return;
    const panSpeed = this.distance * 0.95 * dt;
    const forward = new THREE.Vector3(-Math.sin(this.bearing), 0, -Math.cos(this.bearing));
    const right = new THREE.Vector3(Math.cos(this.bearing), 0, -Math.sin(this.bearing));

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
      if (hit) {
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
        this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch - dy * 0.0045, 0.04, 1.15);
      }
    } else {
      // Scale pan precisely with camera distance & aspect
      const scale = (this.distance * 0.00145) / Math.max(Math.cos(this.pitch), 0.38);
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
        const pt: [number, number, number] = [hit.x, hit.y, hit.z];
        this.callbacks.onMapClick?.(pt, e.shiftKey);
      }
    }
    this.syncHashCamera();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.flyAnim = null;

    const beforeHit = this.raycastGround(e.clientX, e.clientY);
    const zoomFactor = Math.exp(e.deltaY * 0.00125);
    const nextDist = THREE.MathUtils.clamp(this.desiredDistance * zoomFactor, 180, 26000);
    const ratio = nextDist / this.desiredDistance;
    this.desiredDistance = nextDist;

    if (beforeHit && ratio !== 1) {
      // Zoom smoothly toward cursor point on ground plane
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
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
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
      this.distance = THREE.MathUtils.clamp(d, 180, 26000);
      this.desiredDistance = this.distance;
    }
    if (!Number.isNaN(p)) {
      this.pitch = THREE.MathUtils.clamp(p, 0.001, 1.15);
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
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
