"""Pack GTA VI's road path-node graph (63k+ nodes, 145k+ links) into compact public/data/roads.bin.

Binary LRDG v1 format (little-endian):
  magic:      4s   b"LRDG"
  version:    u32  1
  nodeCount:  u32
  edgeCount:  u32
  nodes:      nodeCount * 3 * f32 (Three.js Y-up x, y, z)
  adjOffset:  (nodeCount + 1) * u32
  edgeTo:     edgeCount * u32
  edgeWeight: edgeCount * f32 (cost weighted by speed/road class so GPS prefers highways)
"""
from __future__ import annotations
import json
import math
import struct
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def main() -> None:
    cfg = load_config()
    work_roads = ROOT / "work" / "roads"
    graph_path = work_roads / "paths" / "levels" / "graph.json"

    if not graph_path.exists():
        work_roads.mkdir(parents=True, exist_ok=True)
        print("[roads] Extracting road network graph via SixNG paths (this takes ~2 min once)...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", cfg["sixngWorkDir"],
                "--quiet",
                "paths", "levels.rpf",
                "-o", str(work_roads),
            ],
            check=True,
        )

    print(f"[roads] Loading {graph_path}...")
    g = json.loads(graph_path.read_text(encoding="utf-8"))
    raw_nodes = g["nodes"]
    raw_links = g["links"]

    # Filter out WaterNode so driving GPS routes stay strictly on land roads/bridges!
    old_to_new: dict[int, int] = {}
    kept_coords: list[tuple[float, float, float]] = []
    kept_speed: list[float] = []

    for idx, n in enumerate(raw_nodes):
        flags = n.get("flag_names") or []
        if "WaterNode" in flags:
            continue
        p = n.get("p")
        if not p or len(p) < 3 or p[0] is None or p[1] is None or p[2] is None:
            continue
        # RAGE (x, y, z) -> Three.js Y-up (x, z, -y)
        old_to_new[idx] = len(kept_coords)
        kept_coords.append((float(p[0]), float(p[2]), float(-p[1])))
        spd = float(n.get("speed") or 18.0)
        rc = n.get("road_class", 3)
        # Prefer highways / major roads slightly for realistic GPS routing
        bonus = 1.25 if rc <= 1 else (1.10 if rc == 2 else 1.0)
        kept_speed.append(max(spd, 8.0) * bonus)

    ncount = len(kept_coords)
    adj: list[list[tuple[int, float]]] = [[] for _ in range(ncount)]

    for lnk in raw_links:
        u_old = lnk["from"]
        v_old = lnk["to"]
        u = old_to_new.get(u_old)
        v = old_to_new.get(v_old)
        if u is None or v is None or u == v:
            continue
        ux, uy, uz = kept_coords[u]
        vx, vy, vz = kept_coords[v]
        dist = math.sqrt((vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2)
        if dist <= 0.01 or dist > 2500.0:
            continue
        # Normalize weight to effective meters at 25 m/s reference speed
        avg_spd = 0.5 * (kept_speed[u] + kept_speed[v])
        weight = dist * (25.0 / max(avg_spd, 8.0))
        adj[u].append((v, weight))
        # Always allow reverse traversal with tiny penalty if one-way isn't strictly enforced,
        # or full two-way if lanes_from > 0
        if lnk.get("lanes_from", 0) > 0 or "[two-way road]" in (lnk.get("flag_names") or []):
            adj[v].append((u, weight))
        else:
            adj[v].append((u, weight * 1.15))

    # Deduplicate adjacency lists per node (keep minimum weight edge)
    offsets = [0]
    edge_to: list[int] = []
    edge_weight: list[float] = []
    for u in range(ncount):
        best: dict[int, float] = {}
        for v, w in adj[u]:
            if v not in best or w < best[v]:
                best[v] = w
        for v, w in best.items():
            edge_to.append(v)
            edge_weight.append(w)
        offsets.append(len(edge_to))

    ecount = len(edge_to)
    out = bytearray()
    out.extend(struct.pack("<4sIII", b"LRDG", 1, ncount, ecount))
    for x, y, z in kept_coords:
        out.extend(struct.pack("<3f", x, y, z))
    out.extend(struct.pack(f"<{ncount + 1}I", *offsets))
    out.extend(struct.pack(f"<{ecount}I", *edge_to))
    out.extend(struct.pack(f"<{ecount}f", *edge_weight))

    out_path = ROOT / "public" / "data" / "roads.bin"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(out)
    print(
        f"[roads] Wrote {out_path} ({len(out)/1024/1024:.2f} MB): "
        f"{ncount:,} land road nodes, {ecount:,} directed edges."
    )


if __name__ == "__main__":
    main()
