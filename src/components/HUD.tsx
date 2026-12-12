import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Compass,
  Layers,
  ListFilter,
  MapPin,
  Minus,
  Moon,
  Navigation,
  Plus,
  Route,
  Sun,
} from 'lucide-react';
import type {
  CameraSnapshot,
  HoverInfo,
  LayerToggleState,
  MapPoi,
  RouteResult,
  ThemeName,
} from '../types/map';
import { LayerPanel } from './LayerPanel';

interface HUDProps {
  camera: CameraSnapshot;
  hover: HoverInfo | null;
  hoveredPoi: MapPoi | null;
  theme: ThemeName;
  perspective3D: boolean;
  autoTilt: boolean;
  sunAzimuth: number;
  layers: LayerToggleState;
  mapIndexOpen: boolean;
  nearbyFloors: number[];
  activeFloor: number;
  customMarkersCount: number;
  gpsMode: boolean;
  gpsRoute: RouteResult | null;
  gpsStart: [number, number, number] | null;
  gpsEnd: [number, number, number] | null;
  roadsReady: boolean;
  sectorsLoaded: number;
  totalSectors: number;
  onToggleMapIndex: () => void;
  onSelectFloor: (floor: number) => void;
  onFlyPreset: (x: number, z: number, dist: number, pitch?: number) => void;
  onToggle3D: () => void;
  onToggleTheme: () => void;
  onSetTheme: (t: ThemeName) => void;
  onChangeLayers: (l: LayerToggleState) => void;
  onChangeAutoTilt: (v: boolean) => void;
  onChangeSunAzimuth: (deg: number) => void;
  onToggleGpsMode: () => void;
  onClearGps: () => void;
  onDemoRoute: () => void;
  onClearMarkers: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetNorth: () => void;
}

const PRESETS = [
  { label: 'Vice City', x: -920, z: -560, dist: 2400 },
  { label: 'Vice Beach', x: 1272, z: -1182, dist: 1500 },
  { label: 'Port Gellhorn', x: -6564, z: -3960, dist: 2200 },
  { label: 'Mount Kalaga', x: -3803, z: -6464, dist: 2600 },
  { label: 'Key Lento', x: -2493, z: 6145, dist: 2400 },
  { label: 'Grassrivers', x: -4506, z: 2527, dist: 3200 },
  { label: 'All Leonida', x: -3157, z: -1400, dist: 17500 },
];

const PAUSE_TABS = [
  { id: 'char', label: 'JASON & LUCIA' },
  { id: 'map', label: 'MAP' },
  { id: 'brief', label: 'BRIEF' },
  { id: 'progress', label: 'PROGRESS' },
] as const;

function getLodTierName(zoomFactor: number): { label: string; color: string } {
  if (zoomFactor < 0.08) return { label: 'STATE OVERVIEW', color: '#7dd3fc' };
  if (zoomFactor < 0.20) return { label: 'COUNTY & HIGHWAYS', color: '#22e8cd' };
  if (zoomFactor < 0.42) return { label: 'CITY 3D SKYLINE', color: '#a78bfa' };
  if (zoomFactor < 0.72) return { label: 'DISTRICT & STREETS', color: '#fd8ab4' };
  return { label: 'STREET & INTERIORS', color: '#ffd464' };
}

export const HUD: React.FC<HUDProps> = ({
  camera,
  hover,
  hoveredPoi,
  theme,
  perspective3D,
  autoTilt,
  sunAzimuth,
  layers,
  mapIndexOpen,
  nearbyFloors,
  activeFloor,
  customMarkersCount,
  gpsMode,
  gpsRoute,
  gpsStart,
  gpsEnd: _gpsEnd,
  roadsReady,
  sectorsLoaded,
  totalSectors,
  onToggleMapIndex,
  onSelectFloor,
  onFlyPreset,
  onToggle3D,
  onToggleTheme,
  onSetTheme,
  onChangeLayers,
  onChangeAutoTilt,
  onChangeSunAzimuth,
  onToggleGpsMode,
  onClearGps,
  onDemoRoute,
  onClearMarkers,
  onZoomIn,
  onZoomOut,
  onResetNorth,
}) => {
  const [layersOpen, setLayersOpen] = useState(false);
  const [tabToast, setTabToast] = useState<string | null>(null);
  const crosshairRef = useRef<HTMLDivElement | null>(null);

  const isDay = theme === 'day' || theme === 'radarDay';
  const lodTier = getLodTierName(camera.zoomFactor);
  const bearingDeg = ((camera.bearing * 180) / Math.PI) % 360;

  // 2D Crosshair Reticle follows cursor at 60fps without React re-renders
  useEffect(() => {
    if (perspective3D) return;
    const onMove = (e: PointerEvent) => {
      const el = crosshairRef.current;
      if (!el) return;
      el.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [perspective3D]);

  const handlePauseTabClick = (tabId: string, label: string) => {
    if (tabId === 'map') return;
    setTabToast(`${label} — Map view active in Leonida Atlas`);
    window.setTimeout(() => {
      setTabToast((prev) => (prev?.startsWith(label) ? null : prev));
    }, 2200);
  };

  const formatDist = (m: number) => {
    const miles = m / 1609.344;
    if (miles >= 0.5) return `${miles.toFixed(2)} mi (${(m / 1000).toFixed(2)} km)`;
    return `${Math.round(m)} m`;
  };

  const formatEta = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec % 60);
    return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
  };

  const sortedFloors = [...nearbyFloors].sort((a, b) => b - a);
  const countyText = hover?.hoveredCounty ? hover.hoveredCounty.toUpperCase() : 'LEONIDA';
  const regionText = hover?.nearestLabel || 'State of Leonida';
  const coordsText = hover
    ? `${Math.round(hover.ragePos[0])}, ${Math.round(hover.ragePos[1])}`
    : `${Math.round(camera.targetX)}, ${Math.round(-camera.targetZ)}`;

  return (
    <>
      {/* 2D Crosshair Reticle (hidden in 3D mode or when hovering a POI blip) */}
      {!perspective3D && !hoveredPoi && (
        <div
          ref={crosshairRef}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: 36,
            height: 36,
            marginLeft: -18,
            marginTop: -18,
            pointerEvents: 'none',
            zIndex: 22,
            willChange: 'transform',
          }}
        >
          <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
            <circle cx="18" cy="18" r="10" stroke="rgba(249,249,249,0.72)" strokeWidth="1.4" />
            <circle cx="18" cy="18" r="2" fill="#fd8ab4" />
            <line x1="18" y1="2" x2="18" y2="9" stroke="#f9f9f9" strokeWidth="1.6" />
            <line x1="18" y1="27" x2="18" y2="34" stroke="#f9f9f9" strokeWidth="1.6" />
            <line x1="2" y1="18" x2="9" y2="18" stroke="#f9f9f9" strokeWidth="1.6" />
            <line x1="27" y1="18" x2="34" y2="18" stroke="#f9f9f9" strokeWidth="1.6" />
          </svg>
        </div>
      )}

      {/* ====================================================================
          TOP HEADER BAR (Authentic GTA VI Pause Menu: #20202c gradient)
          ==================================================================== */}
      <header
        className="gta-header-bar"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: 56,
          zIndex: 34,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 16px',
          gap: 12,
        }}
      >
        {/* Left: Map Index Toggle + Brand */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            onClick={onToggleMapIndex}
            className={`hud-btn ${mapIndexOpen ? 'hud-btn-active' : ''}`}
            style={{ padding: '7px 11px', borderRadius: 9 }}
            title="Toggle Map Index Blade (Tab)"
          >
            <ListFilter size={14} color={mapIndexOpen ? '#fd8ab4' : '#e6e6e6'} />
            <span>INDEX</span>
            <span className="gta-keycap" style={{ marginLeft: 2 }}>Tab</span>
          </button>

          <div
            className="font-display"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: '0.14em',
              color: '#e6e6e6',
            }}
          >
            <span
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                background: 'linear-gradient(135deg, #fd8ab4, #22e8cd)',
                color: '#111111',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 900,
              }}
            >
              VI
            </span>
            <span className="hidden sm:inline">LEONIDA</span>
          </div>
        </div>

        {/* Center: Official 4 Pause Menu Tabs */}
        <nav
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 22,
            height: '100%',
            opacity: mapIndexOpen ? 0.42 : 1,
            transition: 'opacity 180ms ease',
          }}
        >
          <span className="gta-keycap" style={{ opacity: 0.65 }}>LB</span>
          {PAUSE_TABS.map((t) => {
            const active = t.id === 'map';
            return (
              <button
                key={t.id}
                onClick={() => handlePauseTabClick(t.id, t.label)}
                className="font-display"
                style={{
                  position: 'relative',
                  height: '100%',
                  background: 'transparent',
                  border: 'none',
                  cursor: active ? 'default' : 'pointer',
                  color: active ? '#fd8ab4' : '#e6e6e6',
                  fontSize: 14,
                  fontWeight: active ? 800 : 600,
                  letterSpacing: '0.12em',
                  padding: '0 4px',
                  transition: 'color 140ms ease',
                }}
              >
                {t.label}
                {active && (
                  <span
                    className="gta-tab-underline"
                    style={{
                      position: 'absolute',
                      left: -14,
                      right: -14,
                      bottom: 0,
                    }}
                  />
                )}
              </button>
            );
          })}
          <span className="gta-keycap" style={{ opacity: 0.65 }}>RB</span>
        </nav>

        {/* Right: Compact Utility Icons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            onClick={onToggle3D}
            className={`hud-btn ${perspective3D ? 'hud-btn-active' : ''}`}
            style={{ padding: '7px 11px', borderRadius: 9 }}
            title="Toggle 3D / 2D View (T)"
          >
            <Box size={14} />
            <span>{perspective3D ? '3D' : '2D'}</span>
          </button>

          <button
            onClick={onToggleTheme}
            className="hud-btn"
            style={{ padding: '7px 10px', borderRadius: 9 }}
            title="Toggle Night / Day (N)"
          >
            {isDay ? <Sun size={14} color="#ffd464" /> : <Moon size={14} color="#7dd3fc" />}
            <span>{isDay ? 'DAY' : 'NIGHT'}</span>
          </button>

          <button
            onClick={onToggleGpsMode}
            className={`hud-btn ${gpsMode ? 'hud-btn-active' : ''}`}
            style={{ padding: '7px 10px', borderRadius: 9 }}
            title="Toggle GPS Waypoint Mode (or Shift+Click)"
          >
            <Navigation size={14} color={gpsMode ? '#22e8cd' : undefined} />
            <span>GPS</span>
          </button>

          <button
            onClick={() => setLayersOpen((v) => !v)}
            className={`hud-btn ${layersOpen ? 'hud-btn-active' : ''}`}
            style={{ padding: '7px 10px', borderRadius: 9 }}
            title="Layers & Lighting Drawer"
          >
            <Layers size={14} />
            <span>LAYERS</span>
          </button>
        </div>
      </header>

      {/* Subtle Pause Tab Toast */}
      {tabToast && (
        <div
          className="gta-prompt-strip"
          style={{
            position: 'fixed',
            top: 66,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 45,
            padding: '7px 14px',
            fontSize: 12,
            fontWeight: 600,
            color: '#fd8ab4',
          }}
        >
          {tabToast}
        </div>
      )}

      {/* Quick Jump Presets + Active GPS Card (top-left below header when Index is closed) */}
      {!mapIndexOpen && (
        <div
          style={{
            position: 'fixed',
            top: 68,
            left: 16,
            zIndex: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxWidth: 'min(440px, calc(100vw - 32px))',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => onFlyPreset(p.x, p.z, p.dist)}
                className="hud-btn"
                style={{
                  padding: '5px 9px',
                  fontSize: 11,
                  borderRadius: 999,
                  background: 'rgba(32, 32, 44, 0.82)',
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          {(gpsMode || gpsStart || gpsRoute) && (
            <div
              className="gta-area-pill"
              style={{
                borderRadius: 12,
                padding: '10px 12px',
                borderWidth: 2,
                borderColor: 'rgba(34, 232, 205, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxWidth: 360,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#22e8cd' }}>
                  <Route size={14} />
                  GPS Route {roadsReady ? '(Road Graph)' : ''}
                </span>
                <button
                  onClick={onClearGps}
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 11 }}
                >
                  Clear
                </button>
              </div>
              {gpsRoute ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                  <span className="font-mono" style={{ color: '#22e8cd', fontWeight: 700 }}>
                    {formatDist(gpsRoute.distanceMeters)}
                  </span>
                  <span className="font-mono" style={{ color: '#e6e6e6' }}>
                    ETA ~{formatEta(gpsRoute.etaSeconds)} · {gpsRoute.nodeCount} pts
                  </span>
                </div>
              ) : (
                <div style={{ fontSize: 11, color: '#cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span>
                    {!gpsStart
                      ? 'Click map to place Start (A)'
                      : 'Click destination to place End (B)'}
                  </span>
                  {!gpsStart && (
                    <button
                      onClick={onDemoRoute}
                      className="hud-btn"
                      style={{ padding: '4px 8px', fontSize: 10, whiteSpace: 'nowrap' }}
                    >
                      Demo Route
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Layers Drawer */}
      <LayerPanel
        open={layersOpen}
        onClose={() => setLayersOpen(false)}
        layers={layers}
        onChangeLayers={onChangeLayers}
        theme={theme}
        onChangeTheme={onSetTheme}
        autoTilt={autoTilt}
        onChangeAutoTilt={onChangeAutoTilt}
        sunAzimuth={sunAzimuth}
        onChangeSunAzimuth={onChangeSunAzimuth}
      />

      {/* ====================================================================
          RIGHT-SIDE MULTI-FLOOR SELECTOR (when zoomed into interiors)
          ==================================================================== */}
      {sortedFloors.length > 0 && (
        <div
          className="gta-prompt-strip"
          style={{
            position: 'fixed',
            right: 16,
            top: '50%',
            transform: 'translateY(-50%)',
            zIndex: 28,
            padding: '8px 6px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <span
            className="font-mono"
            style={{ fontSize: 9, color: '#94a3b8', letterSpacing: '0.1em', marginBottom: 2 }}
          >
            FLOOR
          </span>
          {sortedFloors.map((f) => {
            const active = f === activeFloor;
            return (
              <button
                key={f}
                onClick={() => onSelectFloor(f)}
                className="font-mono"
                style={{
                  width: 36,
                  height: 28,
                  borderRadius: 7,
                  border: active ? '1px solid #fd8ab4' : '1px solid rgba(249,249,249,0.12)',
                  background: active ? 'rgba(253, 138, 180, 0.25)' : 'rgba(16, 16, 24, 0.55)',
                  color: active ? '#fd8ab4' : '#e6e6e6',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {`F${f}`}
              </button>
            );
          })}
          <span className="font-mono" style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>
            [ / ]
          </span>
        </div>
      )}

      {/* ====================================================================
          BOTTOM-LEFT: Authentic GTA VI Area / County / Street Pill
          (Hidden when Map Index Blade is open)
          ==================================================================== */}
      {!mapIndexOpen && (
        <div
          className="gta-area-pill"
          style={{
            position: 'fixed',
            bottom: 16,
            left: 16,
            zIndex: 25,
            padding: '10px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 250,
            maxWidth: 380,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <span
              className="font-display"
              style={{
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: '0.16em',
                color: '#fd8ab4',
                textTransform: 'uppercase',
              }}
            >
              {countyText}
            </span>
            <span className="font-mono" style={{ fontSize: 10, color: '#94a3b8' }}>
              ALT {Math.round(camera.distance)}m · TILT {Math.round((camera.pitch * 180) / Math.PI)}°
            </span>
          </div>

          <div
            className="font-display"
            style={{
              fontSize: 17,
              fontWeight: 800,
              letterSpacing: '0.03em',
              color: '#e6e6e6',
              lineHeight: 1.15,
            }}
          >
            {regionText}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span
              className="gta-street-pill font-mono"
              style={{
                padding: '2px 8px',
                fontSize: 10.5,
                fontWeight: 700,
                letterSpacing: '0.04em',
              }}
            >
              RAGE {coordsText}
            </span>
            <span className="font-mono" style={{ fontSize: 10, color: '#64748b' }}>
              SEC {sectorsLoaded}/{totalSectors}
            </span>
          </div>
        </div>
      )}

      {/* ====================================================================
          BOTTOM-RIGHT: Compass, Zoom +/-, & GTA VI Button Prompts Strip
          ==================================================================== */}
      <div
        style={{
          position: 'fixed',
          bottom: 16,
          right: 16,
          zIndex: 25,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 8,
        }}
      >
        {/* Compass + Zoom Controls + LOD Badge */}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
          <div
            className="gta-prompt-strip"
            style={{
              padding: '5px 10px',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.1em',
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: lodTier.color,
                boxShadow: `0 0 8px ${lodTier.color}`,
              }}
            />
            <span className="font-mono" style={{ color: lodTier.color }}>
              {lodTier.label}
            </span>
          </div>

          <button
            onClick={onResetNorth}
            className="hud-btn"
            style={{ width: 38, height: 38, borderRadius: 11 }}
            title="Recenter North (R)"
          >
            <Compass
              size={18}
              color="#22e8cd"
              style={{ transform: `rotate(${-bearingDeg}deg)`, transition: 'transform 60ms linear' }}
            />
          </button>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button onClick={onZoomIn} className="hud-btn" style={{ width: 36, height: 28, borderRadius: 8 }} title="Zoom In (+)">
              <Plus size={14} />
            </button>
            <button onClick={onZoomOut} className="hud-btn" style={{ width: 36, height: 28, borderRadius: 8 }} title="Zoom Out (-)">
              <Minus size={14} />
            </button>
          </div>
        </div>

        {/* GTA VI Button Prompts Strip */}
        <div
          className="gta-prompt-strip"
          style={{
            padding: '7px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            fontSize: 11,
            color: '#e6e6e6',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="gta-keycap">Shift+Click</span>
            <span>Set Destination</span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="gta-keycap">M</span>
            <span>
              Marker{customMarkersCount > 0 ? ` (${customMarkersCount})` : ''}
            </span>
            {customMarkersCount > 0 && (
              <button
                onClick={onClearMarkers}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#fd8ab4',
                  cursor: 'pointer',
                  fontSize: 10,
                  fontWeight: 700,
                  marginLeft: 2,
                }}
                title="Clear custom markers"
              >
                <MapPin size={11} />
              </button>
            )}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="gta-keycap">T</span>
            <span>3D/2D</span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="gta-keycap">R</span>
            <span>Recenter</span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="gta-keycap">Tab</span>
            <span>Map Index</span>
          </span>
        </div>
      </div>
    </>
  );
};
