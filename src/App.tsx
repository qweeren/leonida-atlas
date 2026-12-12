import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapEngine } from './engine/MapEngine';
import { HUD } from './components/HUD';
import { LabelsOverlay, type LabelsOverlayHandle } from './components/LabelsOverlay';
import { AreaOutlineOverlay, type AreaOutlineOverlayHandle } from './components/AreaOutlineOverlay';
import { BlipsOverlay, type BlipsOverlayHandle } from './components/BlipsOverlay';
import { MapIndexBlade } from './components/MapIndexBlade';
import { FilterRail } from './components/FilterRail';
import type {
  CameraSnapshot,
  HoverInfo,
  LayerToggleState,
  MapLabel,
  MapPoi,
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
  countyOutlines: true,
  interiors: true,
  blips: true,
  wireframe: false,
};

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapEngine | null>(null);
  const labelsOverlayRef = useRef<LabelsOverlayHandle | null>(null);
  const areaOutlineRef = useRef<AreaOutlineOverlayHandle | null>(null);
  const blipsOverlayRef = useRef<BlipsOverlayHandle | null>(null);

  const [loading, setLoading] = useState<{ text: string; pct: number } | null>({
    text: 'Initializing Leonida Atlas 3D...',
    pct: 5,
  });
  const [error, setError] = useState<string | null>(null);
  // The HUD and overlays render once the map's starting view is drawn (or after 1.5 s): painting
  // them first queues their raster ahead of the map's GL work on the GPU process.
  const [uiReady, setUiReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setUiReady(true), 1500);
    return () => clearTimeout(t);
  }, []);

  const [labels, setLabels] = useState<MapLabel[]>([]);
  const [pois, setPois] = useState<MapPoi[]>([]);
  const [theme, setTheme] = useState<ThemeName>('day');
  const [perspective3D, setPerspective3D] = useState(true);
  const [autoTilt, setAutoTilt] = useState(true);
  const [sunAzimuth, setSunAzimuth] = useState(42);
  const [layers, setLayers] = useState<LayerToggleState>(INITIAL_LAYERS);

  const [mapIndexOpen, setMapIndexOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredPoi, setHoveredPoi] = useState<MapPoi | null>(null);
  const [nearbyFloors, setNearbyFloors] = useState<number[]>([]);
  const [activeFloor, setActiveFloor] = useState(0);
  const [customMarkersCount, setCustomMarkersCount] = useState(0);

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
    zoomFactor: 0.08,
  });

  // Throttle React HUD camera telemetry updates to ~15Hz while WebGL + labels/blips stay locked at 60/120 FPS
  const lastHudSync = useRef(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const engine = new MapEngine(el, {
      onLoadingProgress: (text, pct) => {
        setLoading(pct >= 100 ? null : { text, pct });
      },
      onViewComplete: () => setUiReady(true),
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
      onHover: (info) => {
        areaOutlineRef.current?.setHover(info?.worldPos ?? null);
        setHover(info);
      },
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
        areaOutlineRef.current?.updateProjections(cam, w, h, zf);
        labelsOverlayRef.current?.updateProjections(cam, w, h, zf);
      },
      onFrameBlips: (cam, w, h, zf) => {
        blipsOverlayRef.current?.updateProjections(cam, w, h, zf);
      },
      onNearbyFloorsChange: (floors) => {
        setNearbyFloors(floors);
      },
      onCustomMarkersChange: (markers) => {
        setCustomMarkersCount(markers.length);
      },
      onHoveredPoiChange: (poi) => {
        setHoveredPoi(poi);
      },
    });

    engineRef.current = engine;
    engine
      .init()
      .then((data) => {
        setLabels(data.labels);
        setPois(data.pois ?? []);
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

  const handleCloseMapIndex = useCallback(() => setMapIndexOpen(false), []);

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
    setSelectedId(lb.id);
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

  const handleSelectPoi = useCallback((poi: MapPoi) => {
    setSelectedId(poi.id);
    engineRef.current?.flyTo(poi.pos[0], poi.pos[2], 950);
  }, []);

  const handleSetPoiDestination = useCallback((poi: MapPoi) => {
    setSelectedId(poi.id);
    engineRef.current?.setGpsDestination(poi.pos);
  }, []);

  const handleSelectFloor = useCallback((floor: number) => {
    setActiveFloor(floor);
    engineRef.current?.setActiveFloor(floor);
  }, []);

  const handleFlyPreset = useCallback((x: number, z: number, dist: number, pitch?: number) => {
    engineRef.current?.flyTo(x, z, dist, pitch);
  }, []);

  const handleDemoRoute = useCallback(() => {
    engineRef.current?.setGpsRouteEndpoints([1272, 4, -1182], [-6564, 8, -3960]);
    engineRef.current?.flyTo(-2800, -2500, 9200, 0.45);
  }, []);

  // Global hotkeys matching GTA VI Pause Map feel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.code === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        setMapIndexOpen((v) => !v);
      } else if (e.code === 'KeyT') handleToggle3D();
      else if (e.code === 'KeyN') handleToggleTheme();
      else if (e.code === 'KeyR') engineRef.current?.resetNorth();
      else if (e.code === 'KeyM') engineRef.current?.toggleCustomMarkerAtHover();
      else if (e.code === 'BracketLeft') {
        setActiveFloor((prev) => {
          const sorted = [...nearbyFloors].sort((a, b) => a - b);
          const idx = sorted.indexOf(prev);
          const next = idx > 0 ? sorted[idx - 1] : Math.max(-2, prev - 1);
          engineRef.current?.setActiveFloor(next);
          return next;
        });
      } else if (e.code === 'BracketRight') {
        setActiveFloor((prev) => {
          const sorted = [...nearbyFloors].sort((a, b) => a - b);
          const idx = sorted.indexOf(prev);
          const next = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1] : Math.min(10, prev + 1);
          engineRef.current?.setActiveFloor(next);
          return next;
        });
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') engineRef.current?.zoomBy(0.74);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') engineRef.current?.zoomBy(1.35);
      else if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current?.flyTo(-920, -560, 2400);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleToggle3D, handleToggleTheme, nearbyFloors]);

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      {/* WebGL2 3D Canvas */}
      <div
        ref={containerRef}
        style={{
          position: 'fixed',
          inset: 0,
          // Hovered blip: the map's cursor type kHandFinger (its texture isn't located; browser hand).
          cursor: hoveredPoi ? 'pointer' : !perspective3D ? 'none' : gpsMode ? 'crosshair' : 'grab',
        }}
      />

      {uiReady && (<>
      <AreaOutlineOverlay ref={areaOutlineRef} visible={layers.countyOutlines} />

      {/* Crisp 3D-Projected Official Leonida Labels */}
      <LabelsOverlay
        ref={labelsOverlayRef}
        labels={labels}
        visible={layers.labels}
        theme={theme}
      />

      {/* 3D-Projected Interactive POI Blips + Magnetic Hover Tooltip */}
      <BlipsOverlay
        ref={blipsOverlayRef}
        pois={pois}
        visible={layers.blips}
        activeTab={activeTab}
        selectedPoiId={selectedId}
        onSelectPoi={handleSelectPoi}
        onSetDestination={handleSetPoiDestination}
        onHoveredPoiChange={setHoveredPoi}
      />

      {/* Map index filter rail (game UI data), shown while the index is closed */}
      {!mapIndexOpen && <FilterRail activeTab={activeTab} onSelect={setActiveTab} />}

      {/* Collapsible Left Map Index Blade */}
      <MapIndexBlade
        open={mapIndexOpen}
        onClose={handleCloseMapIndex}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        pois={pois}
        labels={labels}
        selectedId={selectedId}
        onSelectPoi={handleSelectPoi}
        onSelectLabel={handleSelectLabel}
      />

      {/* GTA VI Pause Map HUD */}
      <HUD
        camera={camera}
        hover={hover}
        hoveredPoi={hoveredPoi}
        theme={theme}
        perspective3D={perspective3D}
        autoTilt={autoTilt}
        sunAzimuth={sunAzimuth}
        layers={layers}
        mapIndexOpen={mapIndexOpen}
        nearbyFloors={nearbyFloors}
        activeFloor={activeFloor}
        customMarkersCount={customMarkersCount}
        gpsMode={gpsMode}
        gpsRoute={gpsRoute}
        gpsStart={gpsStart}
        gpsEnd={gpsEnd}
        roadsReady={roadsReady}
        sectorsLoaded={sectorsLoaded}
        totalSectors={totalSectors}
        onToggleMapIndex={() => setMapIndexOpen((v) => !v)}
        onSelectFloor={handleSelectFloor}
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
        onClearMarkers={() => engineRef.current?.clearCustomMarkers()}
        onZoomIn={() => engineRef.current?.zoomBy(0.72)}
        onZoomOut={() => engineRef.current?.zoomBy(1.38)}
        onResetNorth={() => engineRef.current?.resetNorth()}
      />

      </>)}
      {/* Progressive Loading Banner */}
      {uiReady && loading && (
        <div
          className="gta-area-pill"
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
              background: 'linear-gradient(90deg, #fd8ab4, #22e8cd)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              marginBottom: 8,
            }}
          >
            LEONIDA ATLAS 3D
          </div>
          <div style={{ fontSize: 12, color: '#e6e6e6', marginBottom: 12 }}>{loading.text}</div>
          <div style={{ width: '100%', height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${loading.pct}%`,
                height: '100%',
                background: 'linear-gradient(90deg, #fd8ab4, #22e8cd)',
                transition: 'width 200ms ease',
              }}
            />
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          className="gta-area-pill"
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
