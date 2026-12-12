import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { gameZoomNorm } from '../engine/gameZoom';
import { GameTooltipCard } from './GameTooltipCard';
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

// Blip size on the pause map: the screen height over the PauseMap view's BlipSizeRatioHD (40,
// map_scripted_tab_map), times the sprite Size / 64 (all these sprites are 64) and the style's
// base scale (blip style component bc99cbff; 1 when the style has none). Every layer (badge,
// icon, dot) is drawn at this size; the textures carry their own padding.
const BLIP_SIZE_RATIO_HD = 40;
export const blipPx = (poi: MapPoi) => (window.innerHeight / BLIP_SIZE_RATIO_HD) * (poi.scale?.[0] ?? 1);

// Map marker in the game's three states: icon (optionally on its badge), dot, hidden.
const PoiMarker: React.FC<{ poi: MapPoi; px: number }> = ({ poi, px }) => {
  const dotPx = window.innerHeight / BLIP_SIZE_RATIO_HD / 2;
  const primary = poi.color || '#d9e6f9';
  const secondary = poi.color2 || '#111111';
  return (
    <>
      <span className="gta-blip-full">
        {poi.badge ? (
          <>
            {/* blip_location_bg_tail: Size 128 in the sprite table, so twice the blip size; its body is centred 4/128 below the sprite's centre. */}
            <span style={{ ...tinted('/data/blips/blip_location_bg_tail.png', primary, 2 * px), left: -px / 2, top: -px / 2 - px / 16 }} />
            <span style={{ position: 'relative', display: 'flex' }}>
              <BlipIcon sprite={poi.sprite} color={secondary} size={px} />
            </span>
          </>
        ) : (
          <span style={{ display: 'flex', filter: `drop-shadow(0 0 1px ${secondary}) drop-shadow(0 0 1px ${secondary})` }}>
            <BlipIcon sprite={poi.sprite} color={primary} size={px} />
          </span>
        )}
      </span>
      {/* Dots measure 20 px of the pip's 46 at 2160 lines whatever the style's scale (F6 captures):
          the pip sprite at half the unscaled blip size. */}
      <span
        className="gta-blip-dot"
        style={{ ...tinted('/data/blips/blip_store_pip.png', primary, dotPx), left: (px - dotPx) / 2, top: (px - dotPx) / 2 }}
      />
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
      onSelectPoi,
      onHoveredPoiChange,
    },
    ref
  ) => {
    const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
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
          const zoomNorm = gameZoomNorm(zoomFactor);

          for (let i = 0; i < filteredPois.length; i++) {
            const el = itemRefs.current[i];
            if (!el) continue;

            const poi = filteredPois[i];
            const isSelected = selectedPoiId === poi.id;
            const [hideBelow, dotBelow] = poi.pip ?? DEFAULT_PIP;
            const mode = isSelected || zoomNorm >= dotBelow ? 'icon' : zoomNorm >= hideBelow ? 'dot' : 'hidden';

            if (mode === 'hidden') {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }
            if (el.dataset.mode !== mode) el.dataset.mode = mode;

            tmpVec.set(poi.pos[0], Math.max(poi.pos[1], 3) + 12, poi.pos[2]);
            tmpVec.project(camera);

            if (tmpVec.z < -1 || tmpVec.z > 1) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }

            const sx = (tmpVec.x * 0.5 + 0.5) * width;
            const sy = (-tmpVec.y * 0.5 + 0.5) * height;

            // Keep clear of top header bar (56px) and edges
            if (sx < 16 || sx > width - 16 || sy < 64 || sy > height - 16) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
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

          // Hovered / selected blip draws above the others.
          for (let i = 0; i < filteredPois.length; i++) {
            const el = itemRefs.current[i];
            if (!el) continue;
            el.style.zIndex = i === bestIdx || selectedPoiId === filteredPois[i].id ? '28' : '16';
          }

          {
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
            <div
              className="gta-blip-inner"
              style={{ width: blipPx(poi), height: blipPx(poi), marginLeft: -blipPx(poi) / 2, marginTop: -blipPx(poi) / 2 }}
            >
              <PoiMarker poi={poi} px={blipPx(poi)} />
            </div>
          </div>
        ))}

        {snappedState && <GameTooltipCard poi={snappedState.poi} />}
      </div>
    );
  }
);

BlipsOverlay.displayName = 'BlipsOverlay';
