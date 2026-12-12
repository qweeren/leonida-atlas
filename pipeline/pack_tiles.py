"""Extract all GTA VI 3D map tiles (maptile_3d01_* + HD buildings) and pack into fast .lmap chunks.

LMAP v1 binary format (little-endian):
  Header (16 bytes):
    magic:      4s   = b"LMAP"
    version:    u32  = 1
    numGroups:  u32
    reserved:   u32  = 0

  For each group (4-byte aligned):
    layerId:     u32
    paletteRow:  u32
    vertexCount: u32
    indexCount:  u32
    indexBytes:  u32  (2 = Uint16, 4 = Uint32)
    bboxMin:     3f
    bboxMax:     3f
    positions:   vertexCount * 3 * f32
    normals:     vertexCount * 3 * i8  (padded to 4-byte boundary)
    color0:      vertexCount * 4 * u8
    color1:      vertexCount * 4 * u8
    indices:     indexCount * (u16 or u32) (padded to 4-byte boundary)
"""
from __future__ import annotations
import json
import math
import os
import struct
import subprocess
import time
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Official layer IDs & their corresponding palette row in palettes.json (0..7)
LAYER_DEFS: dict[str, tuple[int, int]] = {
    "water":             (0, 1),
    "water_shallows":    (1, 1),
    "water_routes":      (2, 1),
    "terrain":           (3, 2),
    "terrain_detail":    (4, 2),
    "routes_aplus":      (5, 3),
    "routes_ab":         (6, 3),
    "routes_cd":         (7, 3),
    "routes_lanes":      (8, 3),
    "routes_rail":       (9, 3),
    "routes_runway":     (10, 3),
    "routes_racetrack":  (11, 3),
    "routes_tunnels":    (12, 3),
    "buildings_std":     (13, 4),
    "buildings_ind":     (14, 5),
    "helipads":          (15, 4),
    "reflections":       (16, 7),
}

# Base layers included in overview.lmap so the entire state of Leonida loads immediately!
OVERVIEW_LAYERS = {0, 1, 3, 5, 6}  # water, shallows, terrain, aplus, ab
BUILDINGS_OVERVIEW_LAYERS = {13}   # buildings_std (streamed right after overview.lmap!)

SECTOR_SIZE = 2048.0


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def classify_member(name: str) -> str | None:
    nl = name.lower()
    if "reflections_blockers" in nl:
        return None  # stencil blockers, not visible geometry
    if "reflections" in nl:
        return "reflections"
    if "water_shallows" in nl:
        return "water_shallows"
    if "water_routes" in nl:
        return "water_routes"
    if "water_std" in nl:
        return "water"
    if "terrain_detail" in nl:
        return "terrain_detail"
    if "terrain_std" in nl:
        return "terrain"
    if "routes_aplus" in nl:
        return "routes_aplus"
    if "routes_ab" in nl:
        return "routes_ab"
    if "routes_cd" in nl:
        return "routes_cd"
    if "routes_lanes" in nl:
        return "routes_lanes"
    if "routes_rail" in nl:
        return "routes_rail"
    if "routes_runway" in nl:
        return "routes_runway"
    if "routes_racetrack" in nl:
        return "routes_racetrack"
    if "routes_tunnels" in nl:
        return "routes_tunnels"
    if "helipads" in nl:
        return "helipads"
    if "buildings_std" in nl:
        return "buildings_std"
    if "building_int" in nl or "_building_std" in nl or "_building_hd" in nl:
        return "buildings_ind"
    return None


def collect_target_ids(cfg: dict) -> list[dict]:
    levels_idx = Path(cfg["sixngWorkDir"]) / "index" / "levels.json"
    data = json.loads(levels_idx.read_text(encoding="utf-8"))
    entries = data["entries"]
    # The 3D map tiles & individual HD map buildings live contiguously in entries[232849:234053]
    # Also scan full list safely by exact name match!
    targets = []
    for i in range(232840, min(len(entries), 234060)):
        e = entries[i]
        name = str(e.get("name") or "")
        if not name:
            continue
        if name.startswith("maptile_3d01_"):
            if "reflections_blockers" in name:
                continue
            targets.append(e)
        elif any(tag in name for tag in ("_building_int_std", "_building_int_hdg", "_building_std", "_building_hd")):
            targets.append(e)
    return targets


def read_accessor_bytes(gltf: dict, bin_data: bytes, acc_idx: int) -> tuple[bytes, int, int, str]:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    cnt = acc["count"]
    ct = acc["componentType"]
    tp = acc["type"]
    comp_sizes = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
    type_counts = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
    elem_sz = comp_sizes[ct] * type_counts[tp]
    stride = bv.get("byteStride", elem_sz)
    if stride == elem_sz:
        return bin_data[off : off + cnt * elem_sz], cnt, ct, tp
    # Strided copy
    out = bytearray(cnt * elem_sz)
    for i in range(cnt):
        src = off + i * stride
        out[i * elem_sz : (i + 1) * elem_sz] = bin_data[src : src + elem_sz]
    return bytes(out), cnt, ct, tp


class LayerBucket:
    __slots__ = ("layer_id", "palette_row", "positions", "normals", "color0", "color1", "indices", "vert_count", "bmin", "bmax")

    def __init__(self, layer_id: int, palette_row: int) -> None:
        self.layer_id = layer_id
        self.palette_row = palette_row
        self.positions = bytearray()
        self.normals = bytearray()
        self.color0 = bytearray()
        self.color1 = bytearray()
        self.indices: list[int] = []
        self.vert_count = 0
        self.bmin = [1e9, 1e9, 1e9]
        self.bmax = [-1e9, -1e9, -1e9]

    def append(
        self,
        pos_bytes: bytes,
        norm_i8_bytes: bytes,
        c0_bytes: bytes,
        c1_bytes: bytes,
        idx_list: list[int],
        vcount: int,
        pmin: list[float],
        pmax: list[float],
    ) -> None:
        base = self.vert_count
        self.positions.extend(pos_bytes)
        self.normals.extend(norm_i8_bytes)
        self.color0.extend(c0_bytes)
        self.color1.extend(c1_bytes)
        if base == 0:
            self.indices.extend(idx_list)
        else:
            self.indices.extend(i + base for i in idx_list)
        self.vert_count += vcount
        for k in range(3):
            if pmin[k] < self.bmin[k]:
                self.bmin[k] = pmin[k]
            if pmax[k] > self.bmax[k]:
                self.bmax[k] = pmax[k]


def drop_overdrawn_triangles(b: "LayerBucket") -> int:
    """Remove triangles that a later triangle in the same bucket covers exactly (same three
    corners within 5 cm). The game draws them in one call and the later one wins the depth
    tie; drawn twice here they z-fight (e.g. white base + coloured detail on HD buildings)."""
    from array import array
    pos = array("f", bytes(b.positions))
    idx = b.indices
    seen: set = set()
    keep: list[int] = []
    for t in range(len(idx) // 3 - 1, -1, -1):
        corners = []
        for k in range(3):
            v = idx[t * 3 + k] * 3
            corners.append((round(pos[v] * 20), round(pos[v + 1] * 20), round(pos[v + 2] * 20)))
        key = tuple(sorted(corners))
        if key in seen:
            continue
        seen.add(key)
        keep.append(t)
    dropped = len(idx) // 3 - len(keep)
    if dropped:
        keep.reverse()
        b.indices = [idx[t * 3 + k] for t in keep for k in range(3)]
    return dropped


def write_lmap(path: Path, buckets: list[LayerBucket]) -> dict:
    valid = [b for b in buckets if b.vert_count > 0 and len(b.indices) > 0]
    for b in valid:
        drop_overdrawn_triangles(b)
    valid.sort(key=lambda b: b.layer_id)
    out = bytearray()
    out.extend(struct.pack("<4sIII", b"LMAP", 1, len(valid), 0))
    total_v = 0
    total_t = 0
    bmin = [1e9, 1e9, 1e9]
    bmax = [-1e9, -1e9, -1e9]
    layer_ids = []

    for b in valid:
        icnt = len(b.indices)
        ibytes = 2 if b.vert_count <= 65535 else 4
        out.extend(
            struct.pack(
                "<IIIII3f3f",
                b.layer_id,
                b.palette_row,
                b.vert_count,
                icnt,
                ibytes,
                b.bmin[0], b.bmin[1], b.bmin[2],
                b.bmax[0], b.bmax[1], b.bmax[2],
            )
        )
        out.extend(b.positions)
        out.extend(b.normals)
        pad_n = (-len(b.normals)) & 3
        if pad_n:
            out.extend(b"\x00" * pad_n)
        out.extend(b.color0)
        out.extend(b.color1)
        if ibytes == 2:
            idx_raw = struct.pack(f"<{icnt}H", *b.indices)
        else:
            idx_raw = struct.pack(f"<{icnt}I", *b.indices)
        out.extend(idx_raw)
        pad_i = (-len(idx_raw)) & 3
        if pad_i:
            out.extend(b"\x00" * pad_i)

        total_v += b.vert_count
        total_t += icnt // 3
        layer_ids.append(b.layer_id)
        for k in range(3):
            bmin[k] = min(bmin[k], b.bmin[k])
            bmax[k] = max(bmax[k], b.bmax[k])

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out)
    return {
        "bytes": len(out),
        "vertices": total_v,
        "triangles": total_t,
        "layers": layer_ids,
        "bboxMin": [round(x, 2) for x in bmin],
        "bboxMax": [round(x, 2) for x in bmax],
    }


def float_normals_to_i8(norm_bytes: bytes, vcount: int) -> bytes:
    floats = struct.unpack(f"<{vcount * 3}f", norm_bytes)
    out = bytearray(vcount * 3)
    for i, v in enumerate(floats):
        iv = int(round(max(-1.0, min(1.0, v)) * 127.0))
        out[i] = iv & 0xFF
    return bytes(out)


def parse_and_accumulate(
    model_dir: Path,
    entry_name: str,
    overview_buckets: dict[int, LayerBucket],
    buildings_buckets: dict[int, LayerBucket],
    sector_buckets: dict[tuple[int, int], dict[int, LayerBucket]],
) -> int:
    glb_path = model_dir / "model.glb"
    mj_path = model_dir / "model.json"
    if not glb_path.exists() or not mj_path.exists():
        return 0

    mj = json.loads(mj_path.read_text(encoding="utf-8"))
    dr = mj.get("drawable", {})
    members: list[str] = dr.get("members", [])
    models: list[dict] = dr.get("models", [])

    # Build map from geometry index -> member name
    geom_to_member: dict[int, str] = {}
    for mod in models:
        mem_idx = mod.get("member")
        mname = members[mem_idx] if (mem_idx is not None and mem_idx < len(members)) else entry_name
        for gi in mod.get("geometries", []):
            geom_to_member[gi] = mname

    member_set = set(members)

    raw = glb_path.read_bytes()
    if len(raw) < 28 or raw[:4] != b"glTF":
        return 0
    jlen = struct.unpack_from("<I", raw, 12)[0]
    gltf = json.loads(raw[20 : 20 + jlen])
    bin_data = raw[20 + jlen + 8 :]

    added = 0
    for mi, mesh in enumerate(gltf.get("meshes", [])):
        # Match mesh name `geomXX_...` to geometry index
        m_title = mesh.get("name", "")
        gi = mi
        if m_title.startswith("geom"):
            try:
                gi = int(m_title[4:].split("_")[0])
            except ValueError:
                gi = mi
        member_name = geom_to_member.get(gi, entry_name)
        # A building can come as X_building[_int]_std plus X_building[_int]_hd/_hdg, two
        # versions of the same shell; the game shows one. Keep the detailed one.
        if member_name.endswith("_std") and any(
            member_name[:-4] + suf in member_set for suf in ("_hd", "_hdg")
        ):
            continue
        layer_name = classify_member(member_name)
        if layer_name is None:
            continue
        layer_id, palette_row = LAYER_DEFS[layer_name]

        for pr in mesh.get("primitives", []):
            attrs = pr.get("attributes", {})
            if "POSITION" not in attrs or "indices" not in pr:
                continue
            pos_acc = gltf["accessors"][attrs["POSITION"]]
            pmin = pos_acc.get("min", [0, 0, 0])
            pmax = pos_acc.get("max", [0, 0, 0])
            # Skip deep underground debug/cull shells (below -150m max height)
            if pmax[1] < -150.0:
                continue

            pos_bytes, vcount, pct, _ = read_accessor_bytes(gltf, bin_data, attrs["POSITION"])
            if pct != 5126 or vcount == 0:
                continue

            if "NORMAL" in attrs:
                n_bytes, ncnt, nct, _ = read_accessor_bytes(gltf, bin_data, attrs["NORMAL"])
                if nct == 5126 and ncnt == vcount:
                    norm_i8 = float_normals_to_i8(n_bytes, vcount)
                else:
                    norm_i8 = bytes([0, 127, 0] * vcount)
            else:
                norm_i8 = bytes([0, 127, 0] * vcount)

            if "_COLOR0" in attrs:
                c0_bytes, c0cnt, c0ct, _ = read_accessor_bytes(gltf, bin_data, attrs["_COLOR0"])
                if c0ct != 5121 or c0cnt != vcount:
                    c0_bytes = bytes([255, 255, 255, 255] * vcount)
            else:
                c0_bytes = bytes([255, 255, 255, 255] * vcount)

            if "_COLOR1" in attrs:
                c1_bytes, c1cnt, c1ct, _ = read_accessor_bytes(gltf, bin_data, attrs["_COLOR1"])
                if c1ct != 5121 or c1cnt != vcount:
                    c1_bytes = bytes([0, 0, 0, 0] * vcount)
            else:
                c1_bytes = bytes([0, 0, 0, 0] * vcount)

            idx_bytes, icnt, ict, _ = read_accessor_bytes(gltf, bin_data, pr["indices"])
            if ict == 5123:
                idx_list = list(struct.unpack(f"<{icnt}H", idx_bytes))
            elif ict == 5125:
                idx_list = list(struct.unpack(f"<{icnt}I", idx_bytes))
            elif ict == 5121:
                idx_list = list(idx_bytes)
            else:
                continue

            # Assign to overview or spatial sector by primitive centroid
            cx = 0.5 * (pmin[0] + pmax[0])
            cz = 0.5 * (pmin[2] + pmax[2])
            sx = math.floor(cx / SECTOR_SIZE)
            sz = math.floor(cz / SECTOR_SIZE)

            if layer_id in OVERVIEW_LAYERS:
                b = overview_buckets.get(layer_id)
                if b is None:
                    b = LayerBucket(layer_id, palette_row)
                    overview_buckets[layer_id] = b
                b.append(pos_bytes, norm_i8, c0_bytes, c1_bytes, idx_list, vcount, pmin, pmax)
            elif layer_id in BUILDINGS_OVERVIEW_LAYERS:
                b = buildings_buckets.get(layer_id)
                if b is None:
                    b = LayerBucket(layer_id, palette_row)
                    buildings_buckets[layer_id] = b
                b.append(pos_bytes, norm_i8, c0_bytes, c1_bytes, idx_list, vcount, pmin, pmax)
            else:
                sb = sector_buckets[(sx, sz)]
                b = sb.get(layer_id)
                if b is None:
                    b = LayerBucket(layer_id, palette_row)
                    sb[layer_id] = b
                b.append(pos_bytes, norm_i8, c0_bytes, c1_bytes, idx_list, vcount, pmin, pmax)
            added += 1
    return added


def main() -> None:
    t0 = time.time()
    cfg = load_config()
    targets = collect_target_ids(cfg)
    print(f"[tiles] Collected {len(targets)} 3D map & HD building entries from levels.rpf.")

    work_extract = ROOT / "work" / "map_models"
    work_extract.mkdir(parents=True, exist_ok=True)
    id_file = work_extract / "map_ids.txt"
    id_file.write_text("\n".join(e["id"] for e in targets) + "\n", encoding="utf-8")

    # Run SixNG extract once with --id-file (resumable, skips already extracted!)
    models_root = work_extract / "models" / "levels"
    existing_glbs = list(models_root.glob("*/model.glb")) if models_root.exists() else []
    if len(existing_glbs) < len(targets) - 10:
        print(f"[tiles] Extracting {len(targets)} entries via SixNG (--id-file)...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", cfg["sixngWorkDir"],
                "--quiet",
                "extract", "levels.rpf",
                "-o", str(work_extract),
                "--id-file", str(id_file),
            ],
            check=True,
        )
        print(f"[tiles] Extraction finished in {time.time() - t0:.1f}s.")
    else:
        print(f"[tiles] Reusing {len(existing_glbs)} already-extracted GLB models.")

    # Map offset hex -> entry name
    off_to_name = {e["id"].split("@")[1]: str(e["name"]) for e in targets}

    overview_buckets: dict[int, LayerBucket] = {}
    buildings_buckets: dict[int, LayerBucket] = {}
    sector_buckets: dict[tuple[int, int], dict[int, LayerBucket]] = defaultdict(dict)

    processed = 0
    meshes_packed = 0
    for sub in sorted(models_root.iterdir()):
        if not sub.is_dir():
            continue
        hex_off = sub.name.rsplit("_", 1)[-1]
        ename = off_to_name.get(hex_off, sub.name)
        meshes_packed += parse_and_accumulate(sub, ename, overview_buckets, buildings_buckets, sector_buckets)
        processed += 1

    print(f"[tiles] Parsed {processed} model folders ({meshes_packed} sub-meshes) in {time.time() - t0:.1f}s.")

    out_data = ROOT / "public" / "data"
    out_tiles = out_data / "tiles"
    out_tiles.mkdir(parents=True, exist_ok=True)

    overview_info = write_lmap(out_data / "overview.lmap", list(overview_buckets.values()))
    print(
        f"[tiles] Wrote overview.lmap: {overview_info['bytes']/1024/1024:.2f} MB, "
        f"{overview_info['vertices']:,} verts, {overview_info['triangles']:,} tris"
    )
    buildings_info = write_lmap(out_data / "buildings.lmap", list(buildings_buckets.values()))
    print(
        f"[tiles] Wrote buildings.lmap: {buildings_info['bytes']/1024/1024:.2f} MB, "
        f"{buildings_info['vertices']:,} verts, {buildings_info['triangles']:,} tris"
    )

    sectors_manifest = []
    total_sector_bytes = 0
    for (sx, sz), buckets_map in sorted(sector_buckets.items()):
        fname = f"sector_{sx}_{sz}.lmap"
        info = write_lmap(out_tiles / fname, list(buckets_map.values()))
        if info["triangles"] == 0:
            continue
        total_sector_bytes += info["bytes"]
        sectors_manifest.append({
            "sx": sx,
            "sz": sz,
            "file": f"tiles/{fname}",
            **info,
        })

    manifest = {
        "version": 1,
        "sectorSize": SECTOR_SIZE,
        "layers": {name: {"id": lid, "paletteRow": prow} for name, (lid, prow) in LAYER_DEFS.items()},
        "overview": {"file": "overview.lmap", **overview_info},
        "buildings": {"file": "buildings.lmap", **buildings_info},
        "sectors": sectors_manifest,
        "stats": {
            "sourceEntries": len(targets),
            "overviewMB": round(overview_info["bytes"] / 1024 / 1024, 2),
            "buildingsMB": round(buildings_info["bytes"] / 1024 / 1024, 2),
            "sectorsMB": round(total_sector_bytes / 1024 / 1024, 2),
            "sectorCount": len(sectors_manifest),
        },
    }
    (out_data / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        f"[tiles] Wrote {len(sectors_manifest)} detail sectors "
        f"({total_sector_bytes/1024/1024:.2f} MB total) + manifest.json in {time.time() - t0:.1f}s."
    )


if __name__ == "__main__":
    main()
