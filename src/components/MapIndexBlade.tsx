import React, { useMemo, useState } from 'react';
import {
  Car,
  Compass,
  Crosshair,
  Flag,
  Home,
  LayoutGrid,
  MapPin,
  Scissors,
  Search,
  Sparkles,
  Star,
  Utensils,
  X,
} from 'lucide-react';
import type { MapLabel, MapPoi } from '../types/map';

export interface FilterTabDef {
  id: string;
  label: string;
  sprite: string;
  FallbackIcon: React.FC<{ size?: number; color?: string }>;
}

export const MAP_INDEX_TABS: FilterTabDef[] = [
  { id: 'all', label: 'All', sprite: 'blip_index_pip', FallbackIcon: LayoutGrid },
  { id: 'activities', label: 'Activities', sprite: 'blip_index_activities', FallbackIcon: Flag },
  { id: 'exploration', label: 'Exploration', sprite: 'blip_index_exploration', FallbackIcon: Compass },
  { id: 'vehicles', label: 'Vehicles', sprite: 'blip_index_vehicles', FallbackIcon: Car },
  { id: 'weapons', label: 'Weapons', sprite: 'blip_index_weapons', FallbackIcon: Crosshair },
  { id: 'food', label: 'Food & Drink', sprite: 'blip_index_food', FallbackIcon: Utensils },
  { id: 'customization', label: 'Customization', sprite: 'blip_index_customization', FallbackIcon: Scissors },
  { id: 'personal', label: 'Personal', sprite: 'blip_index_personal', FallbackIcon: Home },
  { id: 'opportunities', label: 'Opportunities', sprite: 'blip_index_opportunities', FallbackIcon: Sparkles },
  { id: 'story', label: 'Story', sprite: 'blip_index_story', FallbackIcon: Star },
];

type LegendEntry =
  | { kind: 'poi'; key: string; name: string; sub: string; sprite: string; color: string; poi: MapPoi }
  | { kind: 'label'; key: string; name: string; sub: string; color: string; label: MapLabel };

interface MapIndexBladeProps {
  open: boolean;
  onClose: () => void;
  activeTab: string;
  onChangeTab: (tab: string) => void;
  pois: MapPoi[];
  labels: MapLabel[];
  selectedId: string | null;
  onSelectPoi: (poi: MapPoi) => void;
  onSelectLabel: (label: MapLabel) => void;
}

const BlipSpriteIcon: React.FC<{
  sprite: string;
  color: string;
  size?: number;
  FallbackIcon?: React.FC<{ size?: number; color?: string }>;
}> = ({ sprite, color, size = 20, FallbackIcon = MapPin }) => {
  const [failed, setFailed] = useState(false);

  if (failed || !sprite) {
    return <FallbackIcon size={size - 3} color={color} />;
  }

  const url = sprite.endsWith('.png') ? `/data/blips/${sprite}` : `/data/blips/${sprite}.png`;
  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      {/* Hidden img probes asset existence cleanly */}
      <img
        src={url}
        alt=""
        onError={() => setFailed(true)}
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
      />
      <span
        style={{
          width: size,
          height: size,
          backgroundColor: color,
          WebkitMaskImage: `url(${url})`,
          maskImage: `url(${url})`,
          WebkitMaskSize: 'contain',
          maskSize: 'contain',
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center',
          maskPosition: 'center',
          filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.65))',
        }}
      />
    </span>
  );
};

export const MapIndexBlade = React.memo(function MapIndexBlade({
  open,
  onClose,
  activeTab,
  onChangeTab,
  pois,
  labels,
  selectedId,
  onSelectPoi,
  onSelectLabel,
}: MapIndexBladeProps) {
  const [query, setQuery] = useState('');
  const [focusedIndex, setFocusedIndex] = useState(0);

  const activeTabDef = MAP_INDEX_TABS.find((t) => t.id === activeTab) ?? MAP_INDEX_TABS[0];

  const entries = useMemo<LegendEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: LegendEntry[] = [];

    const filteredPois = pois.filter((p) => {
      if (activeTab !== 'all' && p.tab !== activeTab) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.legend ?? "").toLowerCase().includes(q) ||
        p.tab.toLowerCase().includes(q)
      );
    });

    filteredPois.forEach((poi, idx) => {
      list.push({
        kind: 'poi',
        key: `poi:${poi.id}:${idx}`,
        name: poi.name,
        sub: poi.legend || poi.category,
        sprite: poi.sprite,
        color: poi.color || '#fd8ab4',
        poi,
      });
    });

    // Include regions & labels on 'all', 'exploration', or whenever searching
    if (activeTab === 'all' || activeTab === 'exploration' || q.length > 0) {
      const filteredLabels = labels.filter((lb) => {
        if (!q) return true;
        return lb.name.toLowerCase().includes(q) || lb.category.toLowerCase().includes(q);
      });
      for (const lb of filteredLabels) {
        list.push({
          kind: 'label',
          key: `label:${lb.id}:${lb.name}`,
          name: lb.name,
          sub: lb.category,
          color: lb.category === 'city' ? '#fd8ab4' : lb.category === 'county' ? '#22e8cd' : '#e6e6e6',
          label: lb,
        });
      }
    }

    return list;
  }, [pois, labels, activeTab, query]);

  const totalCount = entries.length;
  const clampedFocus = totalCount > 0 ? Math.min(focusedIndex, totalCount - 1) + 1 : 0;

  return (
    <aside
      className="gta-blade"
      style={{
        position: 'fixed',
        top: 56,
        left: 0,
        bottom: 0,
        width: 'min(410px, calc(100vw - 24px))',
        zIndex: 32,
        display: 'flex',
        transform: open ? 'translateX(0)' : 'translateX(-106%)',
        opacity: open ? 1 : 0,
        pointerEvents: open ? 'auto' : 'none',
        transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
      }}
      aria-hidden={!open}
    >
      {/* Vertical Left Filter Rail (SP_Filter_Toolbar) */}
      <div
        style={{
          width: 56,
          flexShrink: 0,
          borderRight: '1px solid rgba(249, 249, 249, 0.10)',
          background: 'rgba(16, 16, 24, 0.55)',
          padding: '12px 6px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 5,
          overflowY: 'auto',
        }}
        className="atlas-scroll"
      >
        {MAP_INDEX_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                onChangeTab(tab.id);
                setFocusedIndex(0);
              }}
              className={`gta-filter-rail-btn ${active ? 'gta-filter-rail-btn-active' : ''}`}
              title={tab.label}
              aria-label={tab.label}
            >
              <BlipSpriteIcon
                sprite={tab.sprite}
                color={active ? '#111111' : '#e6e6e6'}
                size={20}
                FallbackIcon={tab.FallbackIcon}
              />
            </button>
          );
        })}
      </div>

      {/* Main Legend Column */}
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          padding: '14px 14px 12px 14px',
        }}
      >
        {/* Blade Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.16em',
                color: '#fd8ab4',
                textTransform: 'uppercase',
              }}
            >
              MAP INDEX
            </div>
            <div
              className="font-display"
              style={{
                fontSize: 19,
                fontWeight: 800,
                letterSpacing: '0.06em',
                color: '#f9f9f9',
                textTransform: 'uppercase',
              }}
            >
              {activeTabDef.label}
            </div>
          </div>
          <button
            onClick={onClose}
            className="hud-btn"
            style={{ width: 30, height: 30, borderRadius: 8, padding: 0 }}
            title="Close Map Index (Tab)"
          >
            <X size={15} />
          </button>
        </div>

        {/* Search Input */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 11px',
            borderRadius: 10,
            background: 'rgba(14, 14, 22, 0.72)',
            border: '1px solid rgba(249, 249, 249, 0.14)',
            marginBottom: 10,
          }}
        >
          <Search size={14} color="#94a3b8" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocusedIndex(0);
            }}
            placeholder="Search POIs, districts, landmarks..."
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#f9f9f9',
              fontSize: 12.5,
              fontFamily: 'inherit',
            }}
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'flex' }}
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Scrollable Legend List (SV_List) */}
        <div
          className="atlas-scroll"
          style={{
            flex: 1,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            paddingRight: 4,
          }}
        >
          {entries.length === 0 ? (
            <div
              style={{
                padding: '28px 12px',
                textAlign: 'center',
                color: '#94a3b8',
                fontSize: 12,
              }}
            >
              No locations match this filter.
            </div>
          ) : (
            entries.map((entry, idx) => {
              const isSelected =
                selectedId === entry.key ||
                (entry.kind === 'poi' && selectedId === entry.poi.id) ||
                (entry.kind === 'label' && selectedId === entry.label.id);

              return (
                <button
                  key={entry.key}
                  onClick={() => {
                    setFocusedIndex(idx);
                    if (entry.kind === 'poi') onSelectPoi(entry.poi);
                    else onSelectLabel(entry.label);
                  }}
                  onMouseEnter={() => setFocusedIndex(idx)}
                  className={`gta-legend-row ${isSelected ? 'gta-legend-row-active' : ''}`}
                >
                  <div
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 7,
                      background: isSelected ? 'rgba(17, 17, 17, 0.12)' : 'rgba(249, 249, 249, 0.06)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {entry.kind === 'poi' ? (
                      <BlipSpriteIcon sprite={entry.sprite} color={entry.color} size={19} />
                    ) : (
                      <MapPin size={15} color={isSelected ? '#111111' : entry.color} />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {entry.name}
                    </div>
                    <div
                      className="font-mono"
                      style={{
                        fontSize: 10,
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        opacity: isSelected ? 0.78 : 0.6,
                      }}
                    >
                      {entry.sub}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Bottom Item Counter (SP_ItemCounter: X / Y) */}
        <div
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid rgba(249, 249, 249, 0.10)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11,
            color: '#94a3b8',
          }}
        >
          <span>Click any item to focus</span>
          <span className="font-mono" style={{ color: '#f9f9f9', fontWeight: 700 }}>
            {clampedFocus} / {totalCount}
          </span>
        </div>
      </div>
    </aside>
  );
});
