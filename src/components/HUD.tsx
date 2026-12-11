import React, { useMemo, useState } from 'react';
import {
  Box,
  Compass,
  Layers,
  MapPin,
  Moon,
  Navigation,
  Plus,
  Minus,
  Route,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type {
  CameraSnapshot,
  HoverInfo,
  LayerToggleState,
  MapLabel,
  RouteResult,
  ThemeName,
} from '../types/map';
import { LayerPanel } from './LayerPanel';

interface HUDProps {
  labels: MapLabel[];
  camera: CameraSnapshot;
  hover: HoverInfo | null;
  theme: ThemeName;
  perspective3D: boolean;
  autoTilt: boolean;
  sunAzimuth: number;
  layers: LayerToggleState;
  gpsMode: boolean;
  gpsRoute: RouteResult | null;
  gpsStart: [number, number, number] | null;
  gpsEnd: [number, number, number] | null;
  roadsReady: boolean;
  sectorsLoaded: number;
  totalSectors: number;
  onSelectLabel: (label: MapLabel) => void;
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

function getLodTierName(zoomFactor: number): { label: string; color: string } {
  if (zoomFactor < 0.025) return { label: 'STATE OVERVIEW', color: '#7dd3fc' };
  if (zoomFactor < 0.055) return { label: 'COUNTY & HIGHWAYS', color: '#75ead5' };
  if (zoomFactor < 0.095) return { label: 'CITY 3D SKYLINE', color: '#a78bfa' };
  if (zoomFactor < 0.16) return { label: 'DISTRICT & STREETS', color: '#f472b6' };
  return { label: 'STREET & HD BUILDINGS', color: '#ffd166' };
}

export const HUD: React.FC<HUDProps> = ({
  labels,
  camera,
  hover,
  theme,
  perspective3D,
  autoTilt,
  sunAzimuth,
  layers,
  gpsMode,
  gpsRoute,
  gpsStart,
  gpsEnd,
  roadsReady,
  sectorsLoaded,
  totalSectors,
  onSelectLabel,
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
  onZoomIn,
  onZoomOut,
  onResetNorth,
}) => {
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);

  const isDay = theme === 'day' || theme === 'radarDay';
  const lodTier = getLodTierName(camera.zoomFactor);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return labels
      .filter((l) => l.name.toLowerCase().includes(q) || l.category.toLowerCase().includes(q))
      .slice(0, 10);
  }, [query, labels]);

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

  const bearingDeg = ((camera.bearing * 180) / Math.PI) % 360;

  return (
    <>
      {/* TOP LEFT: Brand + Search + Quick Jump */}
      <div
        style={{
          position: 'fixed',
          top: 16,
          left: 16,
          zIndex: 25,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          maxWidth: 'min(390px, calc(100vw - 32px))',
        }}
      >
        <div
          className="glass-panel"
          style={{
            borderRadius: 14,
            padding: '10px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              background: 'linear-gradient(135deg, #ff4fa3, #75ead5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 13,
              color: '#060514',
              flexShrink: 0,
              boxShadow: '0 0 16px rgba(255, 79, 163, 0.4)',
            }}
            className="font-display"
          >
            VI
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Search size={14} color="#94a3b8" />
              <input
                type="text"
                value={query}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Leonida (Vice City, Key Lento, Kalaga...)"
                style={{
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: '#f8fafc',
                  fontSize: 13,
                  width: '100%',
                  fontFamily: 'inherit',
                }}
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Search Dropdown */}
        {searchFocused && searchResults.length > 0 && (
          <div
            className="glass-panel atlas-scroll"
            style={{
              borderRadius: 12,
              padding: 6,
              maxHeight: 280,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {searchResults.map((lb) => (
              <button
                key={lb.id + lb.name}
                onMouseDown={() => {
                  onSelectLabel(lb);
                  setQuery('');
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: '#f1f5f9',
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontSize: 13,
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(117, 234, 213, 0.14)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <MapPin size={13} color="#ff4fa3" />
                  {lb.name}
                </span>
                <span
                  className="font-mono"
                  style={{
                    fontSize: 10,
                    textTransform: 'uppercase',
                    color: '#94a3b8',
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: 'rgba(255,255,255,0.06)',
                  }}
                >
                  {lb.category}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Quick Jump Pills */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => onFlyPreset(p.x, p.z, p.dist)}
              className="hud-btn"
              style={{ padding: '5px 9px', fontSize: 11, borderRadius: 999 }}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Active GPS Route Card */}
        {(gpsMode || gpsStart || gpsRoute) && (
          <div
            className="glass-panel"
            style={{
              borderRadius: 12,
              padding: '10px 12px',
              borderColor: 'rgba(255, 79, 163, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#ff8cc3' }}>
                <Route size={14} />
                GPS Navigation {roadsReady ? '(Real Road Graph)' : ''}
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
                <span className="font-mono" style={{ color: '#75ead5', fontWeight: 600 }}>
                  {formatDist(gpsRoute.distanceMeters)}
                </span>
                <span className="font-mono" style={{ color: '#cbd5e1' }}>
                  ETA ~{formatEta(gpsRoute.etaSeconds)} · {gpsRoute.nodeCount} pts
                </span>
              </div>
            ) : (
              <div style={{ fontSize: 11, color: '#cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>
                  {!gpsStart
                    ? 'Click anywhere on the map to place Start (A)'
                    : 'Click destination on the map to place End (B)'}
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

      {/* TOP RIGHT: Mode & Style Action Bar */}
      <div
        style={{
          position: 'fixed',
          top: 16,
          right: 16,
          zIndex: 25,
          display: 'flex',
          alignItems: 'center',
          gap: 7,
        }}
      >
        <button
          onClick={onToggle3D}
          className={`hud-btn ${perspective3D ? 'hud-btn-active' : ''}`}
          style={{ padding: '9px 13px' }}
          title="Toggle 3D Perspective / 2D Top-Down (T)"
        >
          <Box size={14} />
          <span>{perspective3D ? '3D MAP' : '2D MAP'}</span>
        </button>

        <button
          onClick={onToggleTheme}
          className="hud-btn"
          style={{ padding: '9px 12px' }}
          title="Toggle Night / Day Palette (N)"
        >
          {isDay ? <Sun size={14} color="#ffd166" /> : <Moon size={14} color="#7dd3fc" />}
          <span>{isDay ? 'DAY' : 'NIGHT'}</span>
        </button>

        <button
          onClick={onToggleGpsMode}
          className={`hud-btn ${gpsMode ? 'hud-btn-active' : ''}`}
          style={{ padding: '9px 12px' }}
          title="Toggle GPS Waypoint Mode (or Shift+Click anywhere)"
        >
          <Navigation size={14} />
          <span>GPS</span>
        </button>

        <button
          onClick={() => setLayersOpen((v) => !v)}
          className={`hud-btn ${layersOpen ? 'hud-btn-active' : ''}`}
          style={{ padding: '9px 12px' }}
          title="Layers & Lighting Settings"
        >
          <Layers size={14} />
          <span>LAYERS</span>
        </button>
      </div>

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

      {/* BOTTOM RIGHT: Zoom Controls, Compass, & Active LOD Badge */}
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
        <div
          className="glass-panel"
          style={{
            borderRadius: 10,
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            onClick={onResetNorth}
            className="hud-btn"
            style={{ width: 38, height: 38, borderRadius: 11 }}
            title="Reset North (R)"
          >
            <Compass
              size={18}
              color="#75ead5"
              style={{ transform: `rotate(${-bearingDeg}deg)`, transition: 'transform 60ms linear' }}
            />
          </button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button onClick={onZoomIn} className="hud-btn" style={{ width: 38, height: 32, borderRadius: 9 }} title="Zoom In (+)">
              <Plus size={15} />
            </button>
            <button onClick={onZoomOut} className="hud-btn" style={{ width: 38, height: 32, borderRadius: 9 }} title="Zoom Out (-)">
              <Minus size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* BOTTOM LEFT: Live Coordinates, Region, Altitude, Streaming Status */}
      <div
        className="glass-panel"
        style={{
          position: 'fixed',
          bottom: 16,
          left: 16,
          zIndex: 25,
          borderRadius: 12,
          padding: '8px 13px',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          fontSize: 11,
          color: '#cbd5e1',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: '#64748b', fontWeight: 600 }}>RAGE</span>
          <span className="font-mono" style={{ color: '#f8fafc' }}>
            {hover ? `${Math.round(hover.ragePos[0])}, ${Math.round(hover.ragePos[1])}` : `${Math.round(camera.targetX)}, ${Math.round(-camera.targetZ)}`}
          </span>
        </div>

        {hover?.nearestLabel && (
          <div style={{ color: '#75ead5', fontWeight: 600 }}>
            {hover.nearestLabel}
          </div>
        )}

        <div className="font-mono" style={{ color: '#94a3b8' }}>
          ALT {Math.round(camera.distance)}m · TILT {Math.round((camera.pitch * 180) / Math.PI)}°
        </div>

        <div className="font-mono" style={{ color: '#64748b', fontSize: 10 }}>
          SECTORS {sectorsLoaded}/{totalSectors}
        </div>

        <div style={{ color: '#64748b', fontSize: 10, borderLeft: '1px solid rgba(148,163,184,0.18)', paddingLeft: 10 }}>
          Drag: Pan · Right-Drag: Orbit/Tilt · Shift+Click: GPS
        </div>
      </div>
    </>
  );
};
