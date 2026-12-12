import { takeBootResponse } from './boot';
import type { RouteResult } from '../types/map';

/**
 * Binary road graph format (`roads.bin`, little-endian):
 *   magic:      4s   "LRDG"
 *   version:    u32  1
 *   nodeCount:  u32
 *   edgeCount:  u32
 *   nodes:      nodeCount * 3 * f32 (Three.js Y-up x, y, z)
 *   adjOffset:  (nodeCount + 1) * u32
 *   edgeTo:     edgeCount * u32
 *   edgeWeight: edgeCount * f32 (travel cost in meters / speed factor)
 */

class MinHeap {
  private nodes: number[] = [];
  private scores: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, score: number): void {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.scores.push(score);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.scores[p] <= score) break;
      this.nodes[i] = this.nodes[p];
      this.scores[i] = this.scores[p];
      i = p;
    }
    this.nodes[i] = node;
    this.scores[i] = score;
  }

  pop(): number {
    const top = this.nodes[0];
    const lastNode = this.nodes.pop()!;
    const lastScore = this.scores.pop()!;
    const n = this.nodes.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && this.scores[l] < lastScore) smallest = l;
        if (r < n && this.scores[r] < (smallest === i ? lastScore : this.scores[l])) smallest = r;
        if (smallest === i) break;
        this.nodes[i] = this.nodes[smallest];
        this.scores[i] = this.scores[smallest];
        i = smallest;
      }
      this.nodes[i] = lastNode;
      this.scores[i] = lastScore;
    }
    return top;
  }
}

export class RoadRouter {
  private nodeCount = 0;
  private coords: Float32Array | null = null;
  private adjOffset: Uint32Array | null = null;
  private edgeTo: Uint32Array | null = null;
  private edgeWeight: Float32Array | null = null;
  private grid = new Map<string, number[]>();
  private readonly cellSize = 256;
  public ready = false;

  async load(url: string): Promise<boolean> {
    try {
      const resp = await (takeBootResponse(url) ?? fetch(url));
      if (!resp.ok) return false;
      const buf = await resp.arrayBuffer();
      const view = new DataView(buf);
      if (buf.byteLength < 16) return false;
      const magic =
        String.fromCharCode(view.getUint8(0)) +
        String.fromCharCode(view.getUint8(1)) +
        String.fromCharCode(view.getUint8(2)) +
        String.fromCharCode(view.getUint8(3));
      if (magic !== 'LRDG') return false;

      const nodeCount = view.getUint32(8, true);
      const edgeCount = view.getUint32(12, true);
      let off = 16;

      this.nodeCount = nodeCount;
      this.coords = new Float32Array(buf, off, nodeCount * 3);
      off += nodeCount * 12;

      this.adjOffset = new Uint32Array(buf, off, nodeCount + 1);
      off += (nodeCount + 1) * 4;

      this.edgeTo = new Uint32Array(buf, off, edgeCount);
      off += edgeCount * 4;

      this.edgeWeight = new Float32Array(buf, off, edgeCount);

      // Build spatial hash for fast nearest-road snapping
      this.grid.clear();
      for (let i = 0; i < nodeCount; i++) {
        const x = this.coords[i * 3];
        const z = this.coords[i * 3 + 2];
        const gx = Math.floor(x / this.cellSize);
        const gz = Math.floor(z / this.cellSize);
        const key = `${gx},${gz}`;
        let list = this.grid.get(key);
        if (!list) {
          list = [];
          this.grid.set(key, list);
        }
        list.push(i);
      }

      this.ready = true;
      return true;
    } catch {
      return false;
    }
  }

  findNearestNode(x: number, z: number, maxRadius = 1200): number {
    if (!this.coords) return -1;
    const gx0 = Math.floor(x / this.cellSize);
    const gz0 = Math.floor(z / this.cellSize);
    const maxRing = Math.ceil(maxRadius / this.cellSize);
    let bestIdx = -1;
    let bestD2 = maxRadius * maxRadius;

    for (let ring = 0; ring <= maxRing; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const list = this.grid.get(`${gx0 + dx},${gz0 + dz}`);
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const idx = list[k];
            const nx = this.coords[idx * 3];
            const nz = this.coords[idx * 3 + 2];
            const d2 = (nx - x) * (nx - x) + (nz - z) * (nz - z);
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestIdx !== -1 && ring >= 1) break;
    }
    return bestIdx;
  }

  findRoute(start: [number, number, number], end: [number, number, number]): RouteResult | null {
    if (!this.ready || !this.coords || !this.adjOffset || !this.edgeTo || !this.edgeWeight) {
      // Fallback straight-line GPS beacon when road graph isn't loaded yet
      const dx = end[0] - start[0];
      const dz = end[2] - start[2];
      const dist = Math.hypot(dx, dz);
      return {
        points: [
          [start[0], Math.max(start[1], 3) + 2, start[2]],
          [end[0], Math.max(end[1], 3) + 2, end[2]],
        ],
        distanceMeters: dist,
        nodeCount: 2,
        etaSeconds: dist / 24,
      };
    }

    const sIdx = this.findNearestNode(start[0], start[2]);
    const eIdx = this.findNearestNode(end[0], end[2]);
    if (sIdx === -1 || eIdx === -1) return null;

    const coords = this.coords;
    const adjOffset = this.adjOffset;
    const edgeTo = this.edgeTo;
    const edgeWeight = this.edgeWeight;

    const ex = coords[eIdx * 3];
    const ez = coords[eIdx * 3 + 2];

    const gScore = new Float32Array(this.nodeCount);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(this.nodeCount);
    cameFrom.fill(-1);
    const closed = new Uint8Array(this.nodeCount);

    const open = new MinHeap();
    gScore[sIdx] = 0;
    const h0 = Math.hypot(coords[sIdx * 3] - ex, coords[sIdx * 3 + 2] - ez) * 0.75;
    open.push(sIdx, h0);

    let found = false;
    let expanded = 0;
    const maxExpand = 180000;

    while (open.size > 0 && expanded < maxExpand) {
      const cur = open.pop();
      if (closed[cur]) continue;
      if (cur === eIdx) {
        found = true;
        break;
      }
      closed[cur] = 1;
      expanded++;

      const curG = gScore[cur];
      const eStart = adjOffset[cur];
      const eEnd = adjOffset[cur + 1];
      for (let ei = eStart; ei < eEnd; ei++) {
        const nxt = edgeTo[ei];
        if (closed[nxt]) continue;
        const candG = curG + edgeWeight[ei];
        if (candG < gScore[nxt]) {
          gScore[nxt] = candG;
          cameFrom[nxt] = cur;
          const h = Math.hypot(coords[nxt * 3] - ex, coords[nxt * 3 + 2] - ez) * 0.75;
          open.push(nxt, candG + h);
        }
      }
    }

    if (!found) return null;

    const pathIndices: number[] = [];
    let c = eIdx;
    while (c !== -1) {
      pathIndices.push(c);
      c = cameFrom[c];
    }
    pathIndices.reverse();

    const points: [number, number, number][] = [];
    let totalDist = 0;
    for (let i = 0; i < pathIndices.length; i++) {
      const idx = pathIndices[i];
      const px = coords[idx * 3];
      const py = coords[idx * 3 + 1] + 2.4;
      const pz = coords[idx * 3 + 2];
      points.push([px, py, pz]);
      if (i > 0) {
        const prev = points[i - 1];
        totalDist += Math.hypot(px - prev[0], py - prev[1], pz - prev[2]);
      }
    }

    return {
      points,
      distanceMeters: totalDist,
      nodeCount: points.length,
      etaSeconds: totalDist / 26.8, // ~60 mph average Leonida cruising speed
    };
  }
}
