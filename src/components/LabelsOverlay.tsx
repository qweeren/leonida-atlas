import React, { useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from 'react';
import * as THREE from 'three';
import { gameZoomNorm } from '../engine/gameZoom';
import { hoveredArea } from './AreaOutlineOverlay';
import type { MapLabel, ThemeName } from '../types/map';

export interface LabelsOverlayHandle {
  updateProjections: (camera: THREE.PerspectiveCamera, width: number, height: number, zoomFactor: number) => void;
}

interface LabelsOverlayProps {
  labels: MapLabel[];
  visible: boolean;
  theme: ThemeName;
  onSelectLabel: (label: MapLabel) => void;
}

const tmpVec = new THREE.Vector3();

// Text styles from the game: data.rpf@1c2fb000 table b798585d gives each label category its
// UI style (public/data/map_label_styles.json, written by pipeline/extract_ui.py). Sizes are in
// 2160-high units. The stroke is drawn outside the glyphs (paint-order), Thickness units wide.
interface LabelStyle {
  text: { font: string; size: number; tracking: number };
  fill?: { color: string; alpha: number };
  stroke?: { color: string; alpha: number; thickness: number };
}
const rgba = (c: { color: string; alpha: number }) => {
  const n = parseInt(c.color.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${c.alpha})`;
};
function gameLabelStyle(st: LabelStyle | undefined): React.CSSProperties {
  if (!st) return {};
  const u = window.innerHeight / 2160;
  return {
    fontFamily: `'${st.text.font}'`,
    fontSize: st.text.size * u,
    letterSpacing: st.text.tracking * u,
    lineHeight: 1,
    color: st.fill ? rgba(st.fill) : undefined,
    WebkitTextStroke: st.stroke ? `${2 * st.stroke.thickness * u}px ${rgba(st.stroke)}` : undefined,
    paintOrder: 'stroke fill',
  };
}

function getTierPriority(cat: MapLabel['category']): number {
  switch (cat) {
    case 'state': return 10;
    case 'city': return 9;
    case 'county': return 8;
    case 'ocean': return 7;
    case 'town': return 6;
    case 'district': return 5;
    case 'region': return 4;
    case 'island': return 3;
    case 'landmark': return 2;
    case 'waterway': return 1;
  }
}

export const LabelsOverlay = forwardRef<LabelsOverlayHandle, LabelsOverlayProps>(
  ({ labels, visible, theme, onSelectLabel }, ref) => {
    const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
    const [styles, setStyles] = useState<Record<string, LabelStyle>>({});
    useEffect(() => {
      fetch('/data/map_label_styles.json').then((r) => r.json()).then(setStyles).catch(() => {});
    }, []);

    // Pre-sort labels by tier priority so higher-tier labels win collision avoidance;
    // BOTH the projection loop and JSX map MUST iterate over this exact `sorted` array!
    const sorted = useMemo(
      () => [...labels].sort((a, b) => getTierPriority(b.category) - getTierPriority(a.category)),
      [labels]
    );

    useImperativeHandle(
      ref,
      () => ({
        updateProjections(camera, width, height, zoomFactor) {
          if (!visible) return;
          const placed: { x: number; y: number; w: number; h: number }[] = [];

          for (let i = 0; i < sorted.length; i++) {
            const el = itemRefs.current[i];
            if (!el) continue;
            const lb = sorted[i];

            // The game's zoom band per label (minimap config 11f6827d), in normalised pause-map zoom
            // (ZoomMin 0.04 .. ZoomMax 1.2), the same scale the blip bands use.
            const zoomNorm = gameZoomNorm(zoomFactor);
            const zMin = lb.minZoom;
            const zMax = lb.maxZoom;
            const fadeIn = THREE.MathUtils.smoothstep(zoomNorm, zMin * 0.72, zMin * 1.15 + 0.004);
            const fadeOut = 1.0 - THREE.MathUtils.smoothstep(zoomNorm, zMax * 0.85, zMax * 1.25);
            const alpha = fadeIn * fadeOut;

            if (alpha <= 0.03) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }

            tmpVec.set(lb.pos[0], Math.max(lb.pos[1], 4) + 18, lb.pos[2]);
            tmpVec.project(camera);

            if (tmpVec.z < -1 || tmpVec.z > 1) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }

            const sx = (tmpVec.x * 0.5 + 0.5) * width;
            const sy = (-tmpVec.y * 0.5 + 0.5) * height;

            // Keep labels cleanly inside viewport safe margins & clear of top/bottom HUD chrome
            const inTopLeftHud = sx < 415 && sy < 165;
            const inTopRightHud = sx > width - 385 && sy < 72;
            const inBottomHud = sy > height - 66;
            const outOfMargin = sx < 48 || sx > width - 48 || sy < 36;

            if (outOfMargin || inTopLeftHud || inTopRightHud || inBottomHud) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }

            const estW = lb.name.length * (lb.category === 'state' ? 18 : 8.5) + 18;
            const estH = lb.category === 'state' ? 30 : 22;
            let overlaps = false;
            if (lb.category !== 'state' && lb.category !== 'city') {
              for (let k = 0; k < placed.length; k++) {
                const p = placed[k];
                if (Math.abs(sx - p.x) < (estW + p.w) * 0.5 && Math.abs(sy - p.y) < (estH + p.h) * 0.55) {
                  overlaps = true;
                  break;
                }
              }
            }

            if (overlaps) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }

            placed.push({ x: sx, y: sy, w: estW, h: estH });
            // The hovered area's label measures 1.08-1.12x its point size in the captures (Downtown,
            // Vice-Dale County); other labels exactly their size.
            const hovered = lb.name === hoveredArea.name && hoveredArea.labelCategories.includes(lb.category);
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)${hovered ? ' scale(1.1)' : ''}`;
            el.style.opacity = alpha.toFixed(2);
            el.style.pointerEvents = alpha > 0.35 ? 'auto' : 'none';
          }
        },
      }),
      [sorted, visible]
    );

    if (!visible) return null;

    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          overflow: 'hidden',
          zIndex: 10,
        }}
      >
        {sorted.map((lb, idx) => (
          <div
            key={`${lb.id}_${idx}`}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectLabel(lb);
            }}
            className={`map-label label-${lb.category}`}
            style={{
              opacity: 0,
              ...gameLabelStyle(styles[lb.category]),
              // The game draws county and state names in capitals (F6 captures) though their text is
              // mixed case and no style field differs; city, district and smaller stay as written.
              textTransform: lb.category === 'county' || lb.category === 'state' ? 'uppercase' : undefined,
            }}
            title={`Fly to ${lb.name}`}
          >
            {lb.name}
          </div>
        ))}
      </div>
    );
  }
);
