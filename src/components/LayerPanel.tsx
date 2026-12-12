import React from 'react';
import { Eye, EyeOff, Sun, Sliders, X } from 'lucide-react';
import type { LayerToggleState, ThemeName } from '../types/map';

interface LayerPanelProps {
  open: boolean;
  onClose: () => void;
  layers: LayerToggleState;
  onChangeLayers: (next: LayerToggleState) => void;
  theme: ThemeName;
  onChangeTheme: (next: ThemeName) => void;
  autoTilt: boolean;
  onChangeAutoTilt: (v: boolean) => void;
  sunAzimuth: number;
  onChangeSunAzimuth: (deg: number) => void;
}

const LAYER_ITEMS: { key: keyof LayerToggleState; label: string; badge: string }[] = [
  { key: 'water', label: 'Ocean & Shallows', badge: '3d01_water' },
  { key: 'terrain', label: '3D Terrain & Relief', badge: '3d01_terrain' },
  { key: 'highways', label: 'Interstates & Highways', badge: 'routes_a+/ab' },
  { key: 'localRoads', label: 'Local Streets & Tracks', badge: 'routes_cd' },
  { key: 'lanesAndDetail', label: 'Lane Markings & Detail', badge: 'close LOD' },
  { key: 'buildings', label: '3D City Skyline', badge: 'buildings_std' },
  { key: 'hdBuildings', label: 'HD Hero Buildings', badge: 'buildings_ind' },
  { key: 'reflections', label: 'Water Reflections', badge: '3d01_refl' },
  { key: 'countyOutlines', label: 'Hovered Area Outline', badge: 'hover' },
  { key: 'interiors', label: 'Interior Floorplans', badge: 'multi-floor' },
  { key: 'blips', label: 'POI Map Blips', badge: 'textures.rpf' },
  { key: 'labels', label: 'Region & POI Labels', badge: '136 GXT2' },
  { key: 'wireframe', label: 'Mesh Wireframe', badge: 'debug' },
];

const THEMES: { id: ThemeName; label: string; swatch: string }[] = [
  { id: 'night', label: 'Pause Night', swatch: 'linear-gradient(135deg, #363986, #00625f)' },
  { id: 'day', label: 'Pause Day', swatch: 'linear-gradient(135deg, #549eb6, #8eb2a3)' },
  { id: 'radarNight', label: 'Radar Night', swatch: 'linear-gradient(135deg, #202252, #02746d)' },
  { id: 'radarDay', label: 'Radar Day', swatch: 'linear-gradient(135deg, #4b97b2, #d3cbaf)' },
];

export const LayerPanel: React.FC<LayerPanelProps> = ({
  open,
  onClose,
  layers,
  onChangeLayers,
  theme,
  onChangeTheme,
  autoTilt,
  onChangeAutoTilt,
  sunAzimuth,
  onChangeSunAzimuth,
}) => {
  if (!open) return null;

  const toggle = (key: keyof LayerToggleState) => {
    onChangeLayers({ ...layers, [key]: !layers[key] });
  };

  return (
    <div
      className="gta-area-pill atlas-scroll"
      style={{
        position: 'fixed',
        top: 66,
        right: 16,
        width: 310,
        maxHeight: 'calc(100vh - 150px)',
        overflowY: 'auto',
        borderRadius: 16,
        padding: 16,
        zIndex: 35,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sliders size={15} color="#75ead5" />
          <span className="font-display" style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
            Map Layers & Style
          </span>
        </div>
        <button
          onClick={onClose}
          style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 4 }}
          aria-label="Close layer panel"
        >
          <X size={16} />
        </button>
      </div>

      {/* Official GTA VI Palettes */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.12em', color: '#94a3b8', textTransform: 'uppercase', marginBottom: 8 }}>
          Official Palette (01c2a9000.pso)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {THEMES.map((t) => {
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onChangeTheme(t.id)}
                className={`hud-btn ${active ? 'hud-btn-active' : ''}`}
                style={{ justifyContent: 'flex-start', padding: '7px 9px' }}
              >
                <span
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: 4,
                    background: t.swatch,
                    border: '1px solid rgba(255,255,255,0.35)',
                    flexShrink: 0,
                  }}
                />
                <span style={{ fontSize: 11 }}>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Auto-Tilt & Sun Lighting */}
      <div style={{ marginBottom: 16, paddingBottom: 14, borderBottom: '1px solid rgba(148,163,184,0.14)' }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 12,
            cursor: 'pointer',
            marginBottom: 12,
          }}
        >
          <span style={{ color: '#e2e8f0', fontWeight: 500 }}>Auto-Tilt 3D on Zoom</span>
          <input
            type="checkbox"
            checked={autoTilt}
            onChange={(e) => onChangeAutoTilt(e.target.checked)}
            style={{ width: 15, height: 15, accentColor: '#ff4fa3', cursor: 'pointer' }}
          />
        </label>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Sun size={12} color="#ffd166" />
              SH Light Azimuth
            </span>
            <span className="font-mono" style={{ color: '#e2e8f0' }}>{sunAzimuth}°</span>
          </div>
          <input
            type="range"
            min={0}
            max={360}
            value={sunAzimuth}
            onChange={(e) => onChangeSunAzimuth(Number(e.target.value))}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      {/* Individual 3D Map Layers */}
      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.12em', color: '#94a3b8', textTransform: 'uppercase', marginBottom: 8 }}>
        3D Map Strata
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {LAYER_ITEMS.map((item) => {
          const on = layers[item.key];
          return (
            <button
              key={item.key}
              onClick={() => toggle(item.key)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '7px 10px',
                borderRadius: 9,
                border: `1px solid ${on ? 'rgba(117, 234, 213, 0.25)' : 'rgba(148, 163, 184, 0.1)'}`,
                background: on ? 'rgba(117, 234, 213, 0.08)' : 'rgba(15, 20, 38, 0.45)',
                color: on ? '#f8fafc' : '#64748b',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 500,
                transition: 'all 120ms ease',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {on ? <Eye size={13} color="#75ead5" /> : <EyeOff size={13} color="#64748b" />}
                {item.label}
              </span>
              <span
                className="font-mono"
                style={{
                  fontSize: 10,
                  opacity: 0.65,
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: 'rgba(0,0,0,0.28)',
                }}
              >
                {item.badge}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
