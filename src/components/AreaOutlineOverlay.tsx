import React, { forwardRef, memo, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { gameZoomNorm } from '../engine/gameZoom';
import { fetchJson } from '../engine/dataCache';

// The pause map's hovered-area outline, as the game draws it into its 3840x2160 map target
// (F6 captures, work/vodka/capture-ui): a 3 px solid white core with a 7 px glow on each side
// whose white alpha falls linearly from about 0.37 to 0.09 and then stops.
// The outlined level follows the label zoom bands (minimap config 11f6827d): county labels
// (0.01..0.045) outline counties, city labels (..0.1) cities/towns (map_regions_40), district
// labels (0.1..0.2) neighbourhoods (map_regions_50); closer than that nothing is outlined.

type Ring = [number, number][];
interface Area { name: string; rings: Ring[]; bbox: [number, number, number, number] }

const CORE = 3;
const GLOW = 7;
const glowAlpha = (d: number) => (d > GLOW ? 0 : 0.367 - 0.0402 * d);
// Stacked strokes, widest first, whose combined alpha at distance d from the core is glowAlpha(d).
const GLOW_LAYERS = Array.from({ length: GLOW }, (_, i) => {
  const d = GLOW - i;
  return { half: CORE / 2 + d, alpha: 1 - (1 - glowAlpha(d)) / (1 - glowAlpha(d + 1)) };
});

const levelAt = (zoomNorm: number): 'counties' | 'cities' | 'neighborhoods' | null =>
  zoomNorm < 0.01 ? null : zoomNorm < 0.045 ? 'counties' : zoomNorm < 0.1 ? 'cities' : zoomNorm <= 0.2 ? 'neighborhoods' : null;

const norm = (rings: unknown): Ring[] => {
  const r = rings as Ring[] | Ring;
  if (!Array.isArray(r) || r.length === 0) return [];
  return typeof (r[0] as unknown[])[0] === 'number' ? [r as Ring] : (r as Ring[]);
};

const inside = (x: number, z: number, a: Area) => {
  const [x0, z0, x1, z1] = a.bbox;
  if (x < x0 || x > x1 || z < z0 || z > z1) return false;
  let hit = false;
  for (const ring of a.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) hit = !hit;
    }
  }
  return hit;
};

/** The outlined area this frame, read by LabelsOverlay (its label is drawn larger, as in game). */
export const hoveredArea: { name: string | null; labelCategories: string[] } = { name: null, labelCategories: [] };
const LABEL_CATEGORIES = { counties: ['county'], cities: ['city', 'town'], neighborhoods: ['district'] };

export interface AreaOutlineOverlayHandle {
  setHover: (world: [number, number, number] | null) => void;
  updateProjections: (camera: THREE.PerspectiveCamera, width: number, height: number, zoomFactor: number) => void;
}

const v = new THREE.Vector3();

export const AreaOutlineOverlay = memo(forwardRef<AreaOutlineOverlayHandle, { visible: boolean }>(({ visible }, ref) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levels = useRef<Record<string, Area[]>>({ counties: [], cities: [], neighborhoods: [] });
  const hover = useRef<[number, number, number] | null>(null);
  const drawn = useRef(false);
  const found = useRef<{ h: unknown; level: string | null; src: unknown; area: Area | undefined }>({ h: null, level: null, src: null, area: undefined });

  useEffect(() => {
    fetchJson<any>('/data/regions.json')
      .then((d) => {
        const mk = (list: { name: string; rings: unknown; bbox: [number, number, number, number] }[] = []) =>
          list.map((p) => ({ name: p.name, rings: norm(p.rings), bbox: p.bbox }));
        levels.current = {
          counties: mk(d.counties),
          cities: mk((d.districts || []).filter((p: { category: string }) => p.category === 'city_town_rural')),
          neighborhoods: mk(d.neighborhoods),
        };
      })
      .catch(() => {});
  }, []);

  useImperativeHandle(ref, () => ({
    setHover(world) {
      hover.current = world;
    },
    updateProjections(camera, width, height, zoomFactor) {
      const cv = canvasRef.current;
      if (!cv) return;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(width * dpr) || cv.height !== Math.round(height * dpr)) {
        cv.width = Math.round(width * dpr);
        cv.height = Math.round(height * dpr);
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      // Clear only when something was drawn, and redo the point-in-polygon search only when the
      // hovered point or zoom band changed.
      if (drawn.current) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        drawn.current = false;
      }
      const level = levelAt(gameZoomNorm(zoomFactor));
      const h = hover.current;
      hoveredArea.name = null;
      if (!level || !h) return;
      const q = found.current;
      if (q.h !== h || q.level !== level || q.src !== levels.current) {
        found.current = { h, level, src: levels.current, area: levels.current[level].find((a) => inside(h[0], h[2], a)) };
      }
      const area = found.current.area;
      if (!area) return;
      hoveredArea.name = area.name;
      hoveredArea.labelCategories = LABEL_CATEGORIES[level];
      if (!visible) return;

      drawn.current = true;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      for (const ring of area.rings) {
        let pen = false;
        for (const [x, z] of ring) {
          v.set(x, 6, z).project(camera);
          if (v.z < -1 || v.z > 1) {
            pen = false;
            continue;
          }
          const sx = (v.x * 0.5 + 0.5) * width;
          const sy = (-v.y * 0.5 + 0.5) * height;
          if (pen) ctx.lineTo(sx, sy);
          else ctx.moveTo(sx, sy);
          pen = true;
        }
        ctx.closePath();
      }
      // Widths are in the game's 2160-line units.
      const u = height / 2160;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ffffff';
      for (const l of GLOW_LAYERS) {
        ctx.globalAlpha = l.alpha;
        ctx.lineWidth = 2 * l.half * u;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = CORE * u;
      ctx.stroke();
    },
  }));

  return (
    <canvas
      ref={canvasRef}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
}));
AreaOutlineOverlay.displayName = 'AreaOutlineOverlay';
