import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapEngine } from './engine/MapEngine';
import { HUD } from './components/HUD';
import { LabelsOverlay, type LabelsOverlayHandle } from './components/LabelsOverlay';
import type {
  CameraSnapshot,
  HoverInfo,
  LayerToggleState,
  MapLabel,
  RouteResult,
  ThemeName,
} from './types/map';

const INITIAL_LAYERS: LayerToggleState = {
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

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapEngine | null>(null);
  const labelsOverlayRef = useRef<LabelsOverlayHandle | null>(null);

  const [loading, setLoading] = useState<{ text: string; pct: number } | null>({
    text: 'Initializing Leonida Atlas 3D...',
    pct: 5,
  });
  const [error, setError] = useState<string | null>(null);

  const [labels, setLabels] = useState<MapLabel[]>([]);
  const [theme, setTheme] = useState<ThemeName>('night');
  const [perspective3D, setPerspective3D] = useState(true);
  const [autoTilt, setAutoTilt] = useState(true);
  const [sunAzimuth, setSunAzimuth] = useState(42);
  const [layers, setLayers] = useState<LayerToggleState>(INITIAL_LAYERS);

  const [gpsMode, setGpsMode] = useState(false);
  const gpsModeRef = useRef(false);
  gpsModeRef.current = gpsMode;

  const [gpsRoute, setGpsRoute] = useState<RouteResult | null>(null);
  const [gpsStart, setGpsStart] = useState<[number, number, number] | null>(null);
  const [gpsEnd, setGpsEnd] = useState<[number, number, number] | null>(null);
  const [roadsReady, setRoadsReady] = useState(false);

  const [sectorsLoaded, setSectorsLoaded] = useState(0);
  const [totalSectors, setTotalSectors] = useState(68);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [camera, setCamera] = useState<CameraSnapshot>({
    targetX: -900,
    targetZ: -500,
    distance: 6800,
    pitch: 0.62,
    bearing: 0,
    zoomFactor: 0.03,
  });

  // Throttle React HUD camera telemetry updates to ~15Hz while WebGL + labels stay locked at 60/120 FPS
  const lastHudSync = useRef(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const engine = new MapEngine(el, {
      onLoadingProgress: (text, pct) => {
        setLoading(pct >= 100 ? null : { text, pct });
      },
      onReady: (stats) => {
        setTotalSectors(stats.totalSectors);
        setRoadsReady(stats.roadsReady);
        setLoading(null);
      },
      onCameraMove: (snap) => {
        const now = performance.now();
        if (now - lastHudSync.current > 66) {
          lastHudSync.current = now;
          setCamera(snap);
        }
      },
      onHover: (info) => setHover(info),
      onMapClick: (pos, isShift) => {
        if (isShift || gpsModeRef.current) {
          engine.setGpsPoint(pos);
        }
      },
      onRouteChange: (route, s, e) => {
        setGpsRoute(route);
        setGpsStart(s);
        setGpsEnd(e);
      },
      onSectorsLoaded: (loaded, total) => {
        setSectorsLoaded(loaded);
        setTotalSectors(total);
      },
      onFrameLabels: (cam, w, h, zf) => {
        labelsOverlayRef.current?.updateProjections(cam, w, h, zf);
      },
    });

    engineRef.current = engine;
    engine
      .init()
      .then((data) => {
        setLabels(data.labels);
        setTotalSectors(data.manifest.sectors.length);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
        setLoading(null);
      });

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleToggle3D = useCallback(() => {
    setPerspective3D((prev) => {
      const next = !prev;
      engineRef.current?.setPerspective3D(next);
      return next;
    });
  }, []);

  const handleSetTheme = useCallback((next: ThemeName) => {
    setTheme(next);
    engineRef.current?.setTheme(next);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeName = prev === 'night' || prev === 'radarNight' ? 'day' : 'night';
      engineRef.current?.setTheme(next);
      return next;
    });
  }, []);

  const handleChangeLayers = useCallback((next: LayerToggleState) => {
    setLayers(next);
    engineRef.current?.setLayerToggles(next);
  }, []);

  const handleChangeAutoTilt = useCallback((v: boolean) => {
    setAutoTilt(v);
    engineRef.current?.setAutoTilt(v);
  }, []);

  const handleChangeSunAzimuth = useCallback((deg: number) => {
    setSunAzimuth(deg);
    engineRef.current?.setSunAngle(deg, 52);
  }, []);

  const handleSelectLabel = useCallback((lb: MapLabel) => {
    const dist =
      lb.category === 'state'
        ? 17500
        : lb.category === 'county' || lb.category === 'ocean'
          ? 7500
          : lb.category === 'city'
            ? 2400
            : lb.category === 'region'
              ? 3600
              : 1150;
    engineRef.current?.flyTo(lb.pos[0], lb.pos[2], dist);
  }, []);

  const handleFlyPreset = useCallback((x: number, z: number, dist: number, pitch?: number) => {
    engineRef.current?.flyTo(x, z, dist, pitch);
  }, []);

  const handleDemoRoute = useCallback(() => {
    // Scenic GPS route from Ocean Beach (Vice City) to Port Gellhorn
    engineRef.current?.setGpsRouteEndpoints([1272, 4, -1182], [-6564, 8, -3960]);
    engineRef.current?.flyTo(-2800, -2500, 9200, 0.45);
  }, []);

  // Global hotkeys matching GTA VI map feel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyT') handleToggle3D();
      else if (e.code === 'KeyN') handleToggleTheme();
      else if (e.code === 'KeyR') engineRef.current?.resetNorth();
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') engineRef.current?.zoomBy(0.74);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') engineRef.current?.zoomBy(1.35);
      else if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current?.flyTo(-920, -560, 2400);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleToggle3D, handleToggleTheme]);

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      {/* WebGL2 3D Canvas */}
      <div
        ref={containerRef}
        style={{
          position: 'fixed',
          inset: 0,
          cursor: gpsMode ? 'crosshair' : 'grab',
        }}
      />

      {/* Crisp 3D-Projected Official Leonida Labels */}
      <LabelsOverlay
        ref={labelsOverlayRef}
        labels={labels}
        visible={layers.labels}
        theme={theme}
        onSelectLabel={handleSelectLabel}
      />

      {/* Interactive HUD */}
      <HUD
        labels={labels}
        camera={camera}
        hover={hover}
        theme={theme}
        perspective3D={perspective3D}
        autoTilt={autoTilt}
        sunAzimuth={sunAzimuth}
        layers={layers}
        gpsMode={gpsMode}
        gpsRoute={gpsRoute}
        gpsStart={gpsStart}
        gpsEnd={gpsEnd}
        roadsReady={roadsReady}
        sectorsLoaded={sectorsLoaded}
        totalSectors={totalSectors}
        onSelectLabel={handleSelectLabel}
        onFlyPreset={handleFlyPreset}
        onToggle3D={handleToggle3D}
        onToggleTheme={handleToggleTheme}
        onSetTheme={handleSetTheme}
        onChangeLayers={handleChangeLayers}
        onChangeAutoTilt={handleChangeAutoTilt}
        onChangeSunAzimuth={handleChangeSunAzimuth}
        onToggleGpsMode={() => setGpsMode((v) => !v)}
        onClearGps={() => engineRef.current?.clearGps()}
        onDemoRoute={handleDemoRoute}
        onZoomIn={() => engineRef.current?.zoomBy(0.72)}
        onZoomOut={() => engineRef.current?.zoomBy(1.38)}
        onResetNorth={() => engineRef.current?.resetNorth()}
      />

      {/* Progressive Loading Banner */}
      {loading && (
        <div
          className="glass-panel"
          style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 50,
            borderRadius: 16,
            padding: '22px 28px',
            minWidth: 320,
            textAlign: 'center',
          }}
        >
          <div
            className="font-display"
            style={{
              fontSize: 18,
              fontWeight: 800,
              letterSpacing: '0.14em',
              background: 'linear-gradient(90deg, #ff4fa3, #75ead5)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              marginBottom: 8,
            }}
          >
            LEONIDA ATLAS 3D
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 12 }}>{loading.text}</div>
          <div style={{ width: '100%', height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${loading.pct}%`,
                height: '100%',
                background: 'linear-gradient(90deg, #ff4fa3, #75ead5)',
                transition: 'width 200ms ease',
              }}
            />
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          className="glass-panel"
          style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 60,
            borderRadius: 14,
            padding: '20px 24px',
            borderColor: 'rgba(248, 113, 113, 0.5)',
            maxWidth: 440,
          }}
        >
          <div style={{ fontWeight: 700, color: '#f87171', marginBottom: 6 }}>Map Data Error</div>
          <div style={{ fontSize: 13, color: '#e2e8f0' }}>{error}</div>
        </div>
      )}
    </div>
  );
}
