import React, { useImperativeHandle, useMemo, useRef, forwardRef } from 'react';
import * as THREE from 'three';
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

function getCategoryStyle(cat: MapLabel['category'], isDay: boolean): React.CSSProperties {
  if (cat === 'landmark') {
    return isDay
      ? {
          color: '#0b172a',
          background: 'rgba(248, 252, 255, 0.86)',
          borderColor: 'rgba(20, 48, 86, 0.28)',
          textShadow: 'none',
        }
      : {
          color: '#e8fdf8',
          background: 'rgba(11, 14, 30, 0.78)',
          borderColor: 'rgba(117, 234, 213, 0.36)',
        };
  }

  if (isDay) {
    if (cat === 'ocean' || cat === 'waterway') {
      return {
        color: '#0e3654',
        textShadow: '0 1px 6px rgba(230, 248, 255, 0.92), 0 0 14px rgba(180, 235, 255, 0.75)',
      };
    }
    return {
      color: '#0d182b',
      textShadow: '0 1px 5px rgba(255, 255, 255, 0.95), 0 0 12px rgba(255, 255, 255, 0.85)',
    };
  }

  // Night / Radar Dark palette
  if (cat === 'ocean' || cat === 'waterway') {
    return { color: 'rgba(148, 194, 255, 0.88)' };
  }
  if (cat === 'state') {
    return { color: 'rgba(248, 250, 255, 0.94)' };
  }
  if (cat === 'county') {
    return { color: 'rgba(205, 222, 250, 0.90)' };
  }
  if (cat === 'city') {
    return { color: '#ffffff' };
  }
  return { color: 'rgba(235, 242, 255, 0.94)' };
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
    const isDay = theme === 'day' || theme === 'radarDay';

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

            let zMin = lb.minZoom;
            let zMax = lb.maxZoom;
            if (lb.category === 'city') {
              zMin = 0.012;
              zMax = 0.30;
            } else if (lb.category === 'state') {
              zMin = 0.0;
              zMax = 0.042;
            } else if (lb.category === 'county') {
              zMin = 0.008;
              zMax = 0.068;
            } else if (lb.category === 'district' || lb.category === 'town') {
              zMin = Math.min(zMin, 0.042);
              zMax = 0.44;
            } else if (lb.category === 'landmark') {
              zMin = 0.065;
              zMax = 0.45;
            } else if (lb.category === 'ocean') {
              zMin = 0.0;
              zMax = 0.14;
            }

            const fadeIn = THREE.MathUtils.smoothstep(zoomFactor, zMin * 0.72, zMin * 1.15 + 0.004);
            const fadeOut = 1.0 - THREE.MathUtils.smoothstep(zoomFactor, zMax * 0.85, zMax * 1.25);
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
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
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
              ...getCategoryStyle(lb.category, isDay),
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
