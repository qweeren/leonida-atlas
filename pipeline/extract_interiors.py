"""Extract GTA VI multi-floor interior floorplans (in31 high-precision interiors) into 2048m .lmap chunks.

Recipe (see board #8, res-interiors):
  * levels.json[234054:236206] = 2152 interior drawables (levels.rpf TOC table 1090 rows 0..2151).
  * data.rpf@1c300000 (2072 keys, sorted by 64-bit key) <-> data.rpf@1c31e000 (in31: R + min/max).
  * Match each in31 entry to a drawable row (monotone window, lx_min/lx_max == min[3]/max[3]).
  * world_xy = R^T @ local_xy + pos_xy, where pos_xy = R^T @ [min0 - lx_min, min1 - ly_min]; z = min[2] + (lz - lz_min).
  * Floor encoded as layerId = 100 + clamp(floor, -2, 10) + 2 (paletteRow = 0).
  * Vertices written directly in Three.js world space (x, z-up -> y, -rage_y -> z).
"""
from __future__ import annotations
import json
import math
import struct
import subprocess
from collections import defaultdict
from pathlib import Path

from pack_tiles import LayerBucket, read_accessor_bytes, write_lmap, SECTOR_SIZE

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def load_pso_color_table(pso_path: Path) -> dict[int, str]:
    raw = pso_path.read_bytes()
    out: dict[int, str] = {}
    for off in range(0x0040, min(0x4F28, len(raw) - 20), 20):
        tok = struct.unpack_from("<I", raw, off)[0]
        r, g, b, _ = struct.unpack_from("4B", raw, off + 4)
        out[tok] = f"#{r:02x}{g:02x}{b:02x}"
    return out


def ensure_inputs(cfg: dict) -> tuple[Path, Path]:
    """Return (models_root, pso_data_dir), generating anything missing."""
    meta = ROOT / "work" / "meta"
    pso_dir = meta / "pso" / "data"
    if not (pso_dir / "1c31e000.json").exists() or not (pso_dir / "1c300000.json").exists():
        print("[interiors] Decoding data.rpf PSOs...")
        subprocess.run(
            [cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"],
             "pso", "data.rpf", "--out", str(meta)],
            check=True,
        )
    out = ROOT / "work" / "interior_models"
    out.mkdir(parents=True, exist_ok=True)
    models_root = out / "models" / "levels"
    levels = json.loads((Path(cfg["sixngWorkDir"]) / "index" / "levels.json").read_text(encoding="utf-8"))
    entries = levels["entries"][234054:236206]
    ids_file = out / "interior_ids.txt"
    ids_file.write_text("\n".join(e["id"] for e in entries) + "\n", encoding="utf-8")
    have = len(list(models_root.glob("*/model.glb"))) if models_root.exists() else 0
    if have < len(entries) - 10:
        print(f"[interiors] Extracting {len(entries)} interior drawables...")
        subprocess.run(
            [cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"], "--quiet",
             "extract", "levels.rpf", "--id-file", str(ids_file), "-o", str(out)],
            check=True,
        )
    toc = ROOT / "work" / "interiors" / "levels_toc_files.json"
    if not toc.exists():
        toc.parent.mkdir(parents=True, exist_ok=True)
        print("[interiors] Dumping levels.rpf TOC...")
        with toc.open("wb") as f:
            subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "toc", "--files", "levels.rpf"],
                           check=True, stdout=f)
    return models_root, pso_dir


def row_to_entry_ids(toc_path: Path) -> list[str]:
    t = json.loads(toc_path.read_text(encoding="utf-8-sig"))
    tb = t["tables"][1090]
    base = tb["base"]
    ents = sorted(tb["entries"], key=lambda e: e["row"])
    return [f"levels.rpf@{base + e['offset'] + 16:x}" for e in ents]


def parse_glb(path: Path) -> tuple[dict, bytes] | None:
    raw = path.read_bytes()
    if len(raw) < 28 or raw[:4] != b"glTF":
        return None
    jlen = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20: 20 + jlen]), raw[20 + jlen + 8:]


def glb_local_bbox(gltf: dict) -> tuple[list[float], list[float]] | None:
    """Local RAGE bbox over all meshes: rage = (glb.x, -glb.z, glb.y)."""
    mn = [1e18] * 3
    mx = [-1e18] * 3
    seen = False
    for mesh in gltf.get("meshes", []):
        for pr in mesh.get("primitives", []):
            a = pr.get("attributes", {}).get("POSITION")
            if a is None:
                continue
            acc = gltf["accessors"][a]
            if "min" not in acc:
                continue
            lo, hi = acc["min"], acc["max"]
            rlo = [lo[0], -hi[2], lo[1]]
            rhi = [hi[0], -lo[2], hi[1]]
            for k in range(3):
                mn[k] = min(mn[k], rlo[k])
                mx[k] = max(mx[k], rhi[k])
            seen = True
    return (mn, mx) if seen else None


def floor_of(member: str) -> int | None:
    base = member.lower()
    if base.startswith("singleshader") or base.startswith("multimaterial"):
        return None
    base = base.replace("_alpha", "")
    try:
        return int(base.split("_")[0])
    except ValueError:
        return None


def main() -> None:
    cfg = load_config()
    models_root, pso_dir = ensure_inputs(cfg)
    row_ids = row_to_entry_ids(ROOT / "work" / "interiors" / "levels_toc_files.json")
    id_to_dir: dict[str, Path] = {}
    for d in models_root.iterdir():
        if d.is_dir():
            id_to_dir["levels.rpf@" + d.name.rsplit("_", 1)[-1]] = d

    e300 = json.loads((pso_dir / "1c300000.json").read_text(encoding="utf-8"))
    e31 = json.loads((pso_dir / "1c31e000.json").read_text(encoding="utf-8"))
    keys30 = sorted((it["Key"] for it in e300["objects"]["46721d8800000100"]), key=lambda k: int(k, 16))
    idx30 = {k: i for i, k in enumerate(keys30)}
    in31: dict[str, dict] = {}
    for blk in e31["objects"]["76b86650d90460b8"]:
        for it in blk["626f95cf"]:
            in31[it["key"]] = it["value"]
    print(f"[interiors] {len(keys30)} drawable keys, {len(in31)} in31 entries.")

    # Local bbox per row
    row_bbox: dict[int, tuple[list[float], list[float]]] = {}
    row_glb: dict[int, tuple[dict, bytes]] = {}
    for r, eid in enumerate(row_ids):
        d = id_to_dir.get(eid)
        if d is None or not (d / "model.glb").exists():
            continue
        g = parse_glb(d / "model.glb")
        if g is None:
            continue
        bb = glb_local_bbox(g[0])
        if bb:
            row_bbox[r] = bb
            row_glb[r] = g
    print(f"[interiors] Loaded bboxes for {len(row_bbox)}/{len(row_ids)} drawables.")

    # Monotone matching of in31 keys -> rows
    n_rows = len(row_ids)
    matches: list[tuple[str, int]] = []
    last = -1
    unmatched = 0
    for key in sorted(in31, key=lambda k: int(k, 16)):
        if key not in idx30:
            unmatched += 1
            continue
        v = in31[key]
        mn, mx = v["47b7a1a2"]["min"], v["47b7a1a2"]["max"]
        est = int(idx30[key] * n_rows / len(keys30))
        lo = max(last + 1, est - 40)
        hi = min(n_rows, est + 160)
        found = None
        for r in range(lo, hi):
            bb = row_bbox.get(r)
            if bb and abs(bb[0][0] - mn[3]) < 0.01 and abs(bb[1][0] - mx[3]) < 0.01:
                found = r
                break
        if found is None:
            unmatched += 1
            continue
        matches.append((key, found))
        last = found
    print(f"[interiors] Matched {len(matches)} in31 interiors ({unmatched} unmatched).")

    sector_buckets: dict[tuple[int, int], dict[int, LayerBucket]] = defaultdict(dict)
    floors_by_sector: dict[tuple[int, int], set[int]] = defaultdict(set)
    skipped_clear = 0
    done_interiors = 0

    for key, row in matches:
        v = in31[key]
        R = v["95c7a7a0"]
        Rt = [[R[0][0], R[1][0]], [R[0][1], R[1][1]]]  # R^T (2x2 xy block)
        mn, mx = v["47b7a1a2"]["min"], v["47b7a1a2"]["max"]
        bbmn, bbmx = row_bbox[row]
        gltf, bin_data = row_glb[row]
        offx = mn[0] - bbmn[0]
        offy = mn[1] - bbmn[1]
        px = Rt[0][0] * offx + Rt[0][1] * offy
        py = Rt[1][0] * offx + Rt[1][1] * offy
        z_shift = mn[2] - bbmn[2]

        mj_path = id_to_dir[row_ids[row]] / "model.json"
        mj = json.loads(mj_path.read_text(encoding="utf-8"))
        dr = mj.get("drawable", {})
        members = dr.get("members", [])
        geom_member: dict[int, str] = {}
        for mod in dr.get("models", []):
            mi = mod.get("member")
            mname = members[mi] if mi is not None and mi < len(members) else ""
            for gi in mod.get("geometries", []):
                geom_member[gi] = mname
        mesh_models = {m.get("name"): m.get("model") for m in mj.get("meshes", [])}

        added = False
        for mi_, mesh in enumerate(gltf.get("meshes", [])):
            title = mesh.get("name", "")
            gi = mi_
            if title.startswith("geom"):
                try:
                    gi = int(title[4:].split("_")[0])
                except ValueError:
                    pass
            member = geom_member.get(gi)
            if member is None:
                mdl = mesh_models.get(title)
                member = members[mdl] if mdl is not None and mdl < len(members) else "00"
            fl = floor_of(member)
            if fl is None:
                continue
            layer_id = 100 + max(-2, min(10, fl)) + 2
            for pr in mesh.get("primitives", []):
                attrs = pr.get("attributes", {})
                if "POSITION" not in attrs or "indices" not in pr:
                    continue
                pb, vc, pct, _ = read_accessor_bytes(gltf, bin_data, attrs["POSITION"])
                if pct != 5126 or vc == 0:
                    continue
                pos = struct.unpack(f"<{vc * 3}f", pb)
                nb = None
                if "NORMAL" in attrs:
                    nbb, ncnt, nct, _ = read_accessor_bytes(gltf, bin_data, attrs["NORMAL"])
                    if nct == 5126 and ncnt == vc:
                        nb = struct.unpack(f"<{vc * 3}f", nbb)
                if "_COLOR0" in attrs:
                    c0, c0n, c0t, _ = read_accessor_bytes(gltf, bin_data, attrs["_COLOR0"])
                    if c0t != 5121 or c0n != vc:
                        c0 = bytes([255, 255, 255, 255] * vc)
                else:
                    c0 = bytes([255, 255, 255, 255] * vc)
                if "_COLOR1" in attrs:
                    c1, c1n, c1t, _ = read_accessor_bytes(gltf, bin_data, attrs["_COLOR1"])
                    if c1t != 5121 or c1n != vc:
                        c1 = bytes([0, 0, 0, 0] * vc)
                else:
                    c1 = bytes([0, 0, 0, 0] * vc)
                # Skip depth-clear quads (COLOR0.a == 0 everywhere)
                if all(c0[i] == 0 for i in range(3, len(c0), 4)):
                    skipped_clear += 1
                    continue
                ib, ic, ict, _ = read_accessor_bytes(gltf, bin_data, pr["indices"])
                if ict == 5123:
                    idx = list(struct.unpack(f"<{ic}H", ib))
                elif ict == 5125:
                    idx = list(struct.unpack(f"<{ic}I", ib))
                elif ict == 5121:
                    idx = list(ib)
                else:
                    continue

                out_pos = bytearray()
                out_nrm = bytearray()
                pmin = [1e18] * 3
                pmax = [-1e18] * 3
                for i in range(vc):
                    gx, gy, gz = pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]
                    lx, ly, lz = gx, -gz, gy
                    lx2 = lx - bbmn[0]
                    ly2 = ly - bbmn[1]
                    wx = Rt[0][0] * lx2 + Rt[0][1] * ly2 + px
                    wy = Rt[1][0] * lx2 + Rt[1][1] * ly2 + py
                    wz = lz + z_shift
                    tx, ty, tz = wx, wz, -wy  # three.js
                    out_pos += struct.pack("<3f", tx, ty, tz)
                    if tx < pmin[0]: pmin[0] = tx
                    if ty < pmin[1]: pmin[1] = ty
                    if tz < pmin[2]: pmin[2] = tz
                    if tx > pmax[0]: pmax[0] = tx
                    if ty > pmax[1]: pmax[1] = ty
                    if tz > pmax[2]: pmax[2] = tz
                    if nb:
                        nx, ny, nz = nb[3 * i], nb[3 * i + 1], nb[3 * i + 2]  # glb space (y up), local
                        rx, rz_ = nx, -nz  # rage local x, y
                        wnx = Rt[0][0] * rx + Rt[0][1] * rz_
                        wny = Rt[1][0] * rx + Rt[1][1] * rz_
                        n3 = (wnx, ny, -wny)
                    else:
                        n3 = (0.0, 1.0, 0.0)
                    for c in n3:
                        out_nrm.append(int(round(max(-1.0, min(1.0, c)) * 127.0)) & 0xFF)

                cx = 0.5 * (pmin[0] + pmax[0])
                cz = 0.5 * (pmin[2] + pmax[2])
                sx = math.floor(cx / SECTOR_SIZE)
                sz = math.floor(cz / SECTOR_SIZE)
                sb = sector_buckets[(sx, sz)]
                b = sb.get(layer_id)
                if b is None:
                    b = LayerBucket(layer_id, 0)
                    sb[layer_id] = b
                b.append(bytes(out_pos), bytes(out_nrm), c0, c1, idx, vc, pmin, pmax)
                floors_by_sector[(sx, sz)].add(fl)
                added = True
        if added:
            done_interiors += 1

    out_dir = ROOT / "public" / "data" / "interiors"
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("int_*.lmap"):
        old.unlink()
    sectors = []
    for (sx, sz), bmap in sorted(sector_buckets.items()):
        fname = f"int_{sx}_{sz}.lmap"
        info = write_lmap(out_dir / fname, list(bmap.values()))
        if info["triangles"] == 0:
            continue
        sectors.append({
            "sx": sx, "sz": sz, "file": f"interiors/{fname}",
            "floors": sorted(floors_by_sector[(sx, sz)]),
            "bboxMin": info["bboxMin"], "bboxMax": info["bboxMax"],
            "triangles": info["triangles"], "bytes": info["bytes"],
        })

    # Palettes
    colors = load_pso_color_table(ROOT / "work" / "meta" / "toc_files" / "data" / "01c2a9000.pso")
    mm = json.loads((pso_dir / "1c2fb000.json").read_text(encoding="utf-8"))
    day: list[str] = []
    night: list[str] = []

    def find_pal(o):
        if isinstance(o, dict):
            if "a7a734fb" in o and o["a7a734fb"]:
                return o["a7a734fb"][0]
            for vv in o.values():
                r = find_pal(vv)
                if r:
                    return r
        elif isinstance(o, list):
            for vv in o:
                r = find_pal(vv)
                if r:
                    return r
        return None

    pal = find_pal(mm["objects"]) or find_pal(mm["root"])
    if pal:
        day = [colors.get(h, "#ff00ff") for h in pal["2c56582a"]]
        night = [colors.get(h, "#ff00ff") for h in pal["c206ef0f"]]

    manifest = {
        "sectorSize": 2048,
        "dayPalette": day,
        "nightPalette": night,
        "sectors": sectors,
        "interiorsCount": done_interiors,
    }
    (ROOT / "public" / "data" / "interiors_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    tris = sum(s["triangles"] for s in sectors)
    print(f"[interiors] Wrote {len(sectors)} sectors, {done_interiors} interiors, {tris:,} tris "
          f"({skipped_clear} depth-clear meshes skipped).")
    print(f"[interiors] day={day}\n[interiors] night={night}")


if __name__ == "__main__":
    main()

