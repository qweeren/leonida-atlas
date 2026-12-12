import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapPin, Navigation } from 'lucide-react';
import type { MapPoi } from '../types/map';

export interface BlipsOverlayHandle {
  updateProjections: (
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    zoomFactor: number
  ) => void;
}

interface BlipsOverlayProps {
  pois: MapPoi[];
  visible: boolean;
  activeTab: string;
  selectedPoiId: string | null;
  cursorWorldPos?: [number, number, number] | null;
  onSelectPoi: (poi: MapPoi) => void;
  onSetDestination: (poi: MapPoi) => void;
  onHoveredPoiChange?: (poi: MapPoi | null) => void;
}

const tmpVec = new THREE.Vector3();
const VICE_CITY_POS: [number, number, number] = [-920, 0, -560];
const SNAP_RADIUS_PX = 28;
const DEFAULT_PIP: [number, number] = [0.1, 0.4];

const BlipIcon: React.FC<{ sprite: string; color: string; size?: number }> = ({
  sprite,
  color,
  size = 20,
}) => {
  const [failed, setFailed] = useState(false);

  if (failed || !sprite) {
    return (
      <span
        style={{
          width: size - 6,
          height: size - 6,
          borderRadius: '50%',
          background: color,
          border: '2px solid #111111',
          display: 'inline-block',
        }}
      />
    );
  }

  const url = sprite.endsWith('.png') ? `/data/blips/${sprite}` : `/data/blips/${sprite}.png`;
  return (
    <>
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
          display: 'inline-block',
        }}
      />
    </>
  );
};

const blipUrl = (sprite: string) => (sprite.endsWith('.png') ? `/data/blips/${sprite}` : `/data/blips/${sprite}.png`);

// Texture tinted with a colour: white texels take the colour, black outline stays black.
const tinted = (url: string, color: string, size: number): React.CSSProperties => ({
  position: 'absolute',
  width: size,
  height: size,
  backgroundColor: color,
  backgroundImage: `url(${url})`,
  backgroundSize: 'contain',
  backgroundBlendMode: 'multiply',
  WebkitMaskImage: `url(${url})`,
  maskImage: `url(${url})`,
  WebkitMaskSize: 'contain',
  maskSize: 'contain',
});

// Map marker in the game's three states: icon (optionally on its badge), dot, hidden.
const PoiMarker: React.FC<{ poi: MapPoi }> = ({ poi }) => {
  const primary = poi.color || '#d9e6f9';
  const secondary = poi.color2 || '#111111';
  return (
    <>
      <span className="gta-blip-full">
        {poi.badge ? (
          <>
            <span style={tinted('/data/blips/blip_location_bg.png', primary, 24)} />
            <span style={{ position: 'relative', display: 'flex' }}>
              <BlipIcon sprite={poi.sprite} color={secondary} size={15} />
            </span>
          </>
        ) : (
          <span style={{ display: 'flex', filter: `drop-shadow(0 0 1px ${secondary}) drop-shadow(0 0 1px ${secondary})` }}>
            <BlipIcon sprite={poi.sprite} color={primary} size={20} />
          </span>
        )}
      </span>
      <span className="gta-blip-dot" style={tinted('/data/blips/blip_store_pip.png', primary, 10)} />
    </>
  );
};

export const BlipsOverlay = forwardRef<BlipsOverlayHandle, BlipsOverlayProps>(
  (
    {
      pois,
      visible,
      activeTab,
      selectedPoiId,
      cursorWorldPos,
      onSelectPoi,
      onSetDestination,
      onHoveredPoiChange,
    },
    ref
  ) => {
    const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
    const ringRefs = useRef<(HTMLSpanElement | null)[]>([]);
    const cursorPosRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
    const lastSnappedIdRef = useRef<string | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);

    // Markers and the hover card take pointer events, so a wheel over them never reaches the
    // map. Hand it to the map canvas under the cursor (same position, so zoom stays anchored).
    useEffect(() => {
      const root = rootRef.current;
      if (!root) return;
      const onWheel = (e: WheelEvent) => {
        const canvas = document
          .elementsFromPoint(e.clientX, e.clientY)
          .find((el): el is HTMLCanvasElement => el instanceof HTMLCanvasElement);
        if (!canvas) return;
        e.preventDefault();
        canvas.dispatchEvent(new WheelEvent('wheel', e));
      };
      root.addEventListener('wheel', onWheel, { passive: false });
      return () => root.removeEventListener('wheel', onWheel);
    }, [visible]);
    const hoverLockRef = useRef(false);

    const [snappedState, setSnappedState] = useState<{
      poi: MapPoi;
      sx: number;
      sy: number;
    } | null>(null);

    const filteredPois = useMemo(() => {
      if (activeTab === 'all') return pois;
      return pois.filter((p) => p.tab === activeTab);
    }, [pois, activeTab]);

    useEffect(() => {
      const onMove = (e: PointerEvent) => {
        cursorPosRef.current.x = e.clientX;
        cursorPosRef.current.y = e.clientY;
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      return () => window.removeEventListener('pointermove', onMove);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        updateProjections(camera, width, height, zoomFactor) {
          if (!visible || filteredPois.length === 0) {
            if (lastSnappedIdRef.current !== null) {
              lastSnappedIdRef.current = null;
              setSnappedState(null);
              onHoveredPoiChange?.(null);
            }
            return;
          }

          const cx = cursorPosRef.current.x;
          const cy = cursorPosRef.current.y;
          let bestIdx = -1;
          let bestDistSq = SNAP_RADIUS_PX * SNAP_RADIUS_PX;
          let bestSx = 0;
          let bestSy = 0;

          // The game's zoom bands per blip style: icon above pip[1], dot from pip[0] to pip[1],
          // hidden below pip[0]. Styles without a band use the base style's (0.1, 0.4).
          const zoomNorm = (zoomFactor - 0.04) / 1.16;

          for (let i = 0; i < filteredPois.length; i++) {
            const el = itemRefs.current[i];
            const ring = ringRefs.current[i];
            if (!el) continue;

            const poi = filteredPois[i];
            const isSelected = selectedPoiId === poi.id;
            const [hideBelow, dotBelow] = poi.pip ?? DEFAULT_PIP;
            const mode = isSelected || zoomNorm >= dotBelow ? 'icon' : zoomNorm >= hideBelow ? 'dot' : 'hidden';

            if (mode === 'hidden') {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              if (ring) ring.style.display = 'none';
              continue;
            }
            if (el.dataset.mode !== mode) el.dataset.mode = mode;

            tmpVec.set(poi.pos[0], Math.max(poi.pos[1], 3) + 12, poi.pos[2]);
            tmpVec.project(camera);

            if (tmpVec.z < -1 || tmpVec.z > 1) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              if (ring) ring.style.display = 'none';
              continue;
            }

            const sx = (tmpVec.x * 0.5 + 0.5) * width;
            const sy = (-tmpVec.y * 0.5 + 0.5) * height;

            // Keep clear of top header bar (56px) and edges
            if (sx < 16 || sx > width - 16 || sy < 64 || sy > height - 16) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              if (ring) ring.style.display = 'none';
              continue;
            }

            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';

            const dx = sx - cx;
            const dy = sy - cy;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = i;
              bestSx = sx;
              bestSy = sy;
            }
          }

          // Update ring/snap classes directly on DOM
          for (let i = 0; i < filteredPois.length; i++) {
            const el = itemRefs.current[i];
            const ring = ringRefs.current[i];
            if (!el || !ring) continue;
            const isSnapped = i === bestIdx || selectedPoiId === filteredPois[i].id;
            if (isSnapped) {
              el.classList.add('gta-blip-snapped');
              el.style.zIndex = '28';
              ring.style.display = 'block';
            } else {
              el.classList.remove('gta-blip-snapped');
              el.style.zIndex = '16';
              ring.style.display = 'none';
            }
          }

          if (!hoverLockRef.current) {
            const nextPoi = bestIdx >= 0 ? filteredPois[bestIdx] : null;
            const nextId = nextPoi ? nextPoi.id : null;
            if (nextId !== lastSnappedIdRef.current) {
              lastSnappedIdRef.current = nextId;
              if (nextPoi) {
                setSnappedState({ poi: nextPoi, sx: bestSx, sy: bestSy });
              } else {
                setSnappedState(null);
              }
              onHoveredPoiChange?.(nextPoi);
            } else if (nextPoi && snappedState) {
              // Keep card anchored smoothly if camera moved while snapped
              if (
                Math.abs(snappedState.sx - bestSx) > 4 ||
                Math.abs(snappedState.sy - bestSy) > 4
              ) {
                setSnappedState({ poi: nextPoi, sx: bestSx, sy: bestSy });
              }
            }
          }
        },
      }),
      [visible, filteredPois, selectedPoiId, onHoveredPoiChange, snappedState]
    );

    if (!visible) return null;

    const refOrigin = cursorWorldPos ?? VICE_CITY_POS;
    const distMeters = snappedState
      ? Math.hypot(
          snappedState.poi.pos[0] - refOrigin[0],
          snappedState.poi.pos[2] - refOrigin[2]
        )
      : 0;
    const distLabel =
      distMeters >= 1000
        ? `${(distMeters / 1609.344).toFixed(2)} mi (${(distMeters / 1000).toFixed(1)} km)`
        : `${Math.round(distMeters)} m`;

    return (
      <div
        ref={rootRef}
        style={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          overflow: 'hidden',
          zIndex: 16,
        }}
      >
        {filteredPois.map((poi, idx) => (
          <div
            key={poi.id}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            className="gta-blip"
            style={{ opacity: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPoi(poi);
            }}
          >
            <div className="gta-blip-inner">
              <span
                ref={(el) => {
                  ringRefs.current[idx] = el;
                }}
                className="gta-blip-ring"
                style={{ display: 'none' }}
              />
              <PoiMarker poi={poi} />
            </div>
          </div>
        ))}

        {/* Authentic GTA VI map_scripted_cursor_tag Hover Card */}
        {snappedState && (
          <div
            className="gta-cursor-tag"
            onMouseEnter={() => {
              hoverLockRef.current = true;
            }}
            onMouseLeave={() => {
              hoverLockRef.current = false;
            }}
            style={{
              position: 'fixed',
              left: Math.min(
                Math.max(snappedState.sx + 20, 16),
                window.innerWidth - 280
              ),
              top: Math.min(
                Math.max(snappedState.sy - 28, 68),
                window.innerHeight - 150
              ),
              width: 262,
              padding: '10px 12px',
              zIndex: 42,
              pointerEvents: 'auto',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 6 }}>
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  background: 'rgba(249, 249, 249, 0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <BlipIcon
                  sprite={snappedState.poi.sprite}
                  color={snappedState.poi.color || '#fd8ab4'}
                  size={20}
                />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: '#f9f9f9',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {snappedState.poi.name}
                </div>
                <div
                  className="font-mono"
                  style={{
                    fontSize: 10,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: '#fd8ab4',
                  }}
                >
                  {snappedState.poi.legend || snappedState.poi.category}
                </div>
              </div>
            </div>

            {snappedState.poi.description && (
              <div style={{ fontSize: 12, lineHeight: 1.4, color: '#e2e8f0', marginBottom: 9 }}>
                {snappedState.poi.description}
              </div>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 11,
                color: '#cbd5e1',
                marginBottom: 9,
              }}
            >
              <span>{cursorWorldPos ? 'From Cursor' : 'From Vice City'}</span>
              <span className="font-mono" style={{ color: '#22e8cd', fontWeight: 600 }}>
                {distLabel}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onSetDestination(snappedState.poi);
                }}
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(34, 232, 205, 0.65)',
                  background: 'rgba(34, 232, 205, 0.16)',
                  color: '#f9f9f9',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Navigation size={12} color="#22e8cd" />
                Set Destination
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPoi(snappedState.poi);
                }}
                style={{
                  padding: '6px 9px',
                  borderRadius: 8,
                  border: '1px solid rgba(249, 249, 249, 0.2)',
                  background: 'rgba(249, 249, 249, 0.08)',
                  color: '#e6e6e6',
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
                title="Focus camera on POI"
              >
                <MapPin size={12} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
);

BlipsOverlay.displayName = 'BlipsOverlay';
