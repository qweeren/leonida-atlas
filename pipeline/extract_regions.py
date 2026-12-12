"""Extract official GTA VI state, county, and district boundary polygons into public/data/regions.json."""
from __future__ import annotations
import json
import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def joaat(s: str) -> int:
    h = 0
    for b in s.lower().encode("utf-8"):
        h = (h + b) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h = (h ^ (h >> 6)) & 0xFFFFFFFF
    h = (h + (h << 3)) & 0xFFFFFFFF
    h = (h ^ (h >> 11)) & 0xFFFFFFFF
    h = (h + (h << 15)) & 0xFFFFFFFF
    return h


def load_english_text_table(cfg: dict, meta_dir: Path) -> dict[int, str]:
    text_json = meta_dir / "text" / "data" / "19be010.json"
    if not text_json.exists():
        print("[regions] Extracting English text table (data.rpf@19be010)...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", cfg["sixngWorkDir"],
                "text", "data.rpf",
                "-o", str(meta_dir),
                "--only", "19be010",
            ],
            check=True,
        )
    raw = json.loads(text_json.read_text(encoding="utf-8"))
    src = raw.get("strings", raw.get("entries", raw))
    return {int(k, 16): v for k, v in src.items() if isinstance(v, str)}


def ensure_gameshapes(cfg: dict, out_dir: Path) -> Path:
    loc_file = out_dir / "gameshapes" / "locations.jsonl"
    if not loc_file.exists():
        print("[regions] Running sixng gameshapes --all...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", cfg["sixngWorkDir"],
                "gameshapes", "--all",
                "-o", str(out_dir),
            ],
            check=True,
        )
    return loc_file


def rdp_simplify(pts: list[list[float]], max_pts: int = 120) -> list[list[float]]:
    """Lightly simplify a closed polygon ring if it exceeds max_pts."""
    if len(pts) <= max_pts:
        return pts

    def perp_dist(p: list[float], a: list[float], b: list[float]) -> float:
        dx, dz = b[0] - a[0], b[1] - a[1]
        if dx == 0.0 and dz == 0.0:
            return math.hypot(p[0] - a[0], p[1] - a[1])
        return abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dz) / math.hypot(dx, dz)

    def rdp(arr: list[list[float]], eps: float) -> list[list[float]]:
        if len(arr) < 3:
            return arr
        dmax = 0.0
        idx = 0
        for i in range(1, len(arr) - 1):
            d = perp_dist(arr[i], arr[0], arr[-1])
            if d > dmax:
                dmax = d
                idx = i
        if dmax > eps:
            left = rdp(arr[: idx + 1], eps)
            right = rdp(arr[idx:], eps)
            return left[:-1] + right
        return [arr[0], arr[-1]]

    eps = 5.0
    res = pts
    while len(res) > max_pts and eps < 500.0:
        res = rdp(pts, eps)
        eps *= 1.5
    return res


def convert_ring(verts: list[list[float]], simplify_over: int = 0) -> tuple[list[list[float]], list[float]]:
    ring = [[round(float(x), 2), round(-float(y), 2)] for x, y in verts]
    if simplify_over > 0 and len(ring) > simplify_over:
        ring = rdp_simplify(ring, simplify_over)
    xs = [p[0] for p in ring]
    zs = [p[1] for p in ring]
    bbox = [min(xs), min(zs), max(xs), max(zs)]
    return ring, bbox


def main() -> None:
    cfg = load_config()
    gs_dir = ROOT / "work" / "gameshapes"
    meta_dir = ROOT / "work" / "meta"
    loc_file = ensure_gameshapes(cfg, gs_dir)
    gxt = load_english_text_table(cfg, meta_dir)

    state = None
    counties = []
    districts = []
    neighborhoods = []

    for line in loc_file.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        d = json.loads(line)
        fn = d.get("filename") or ""
        sh = d.get("shape") or {}
        if sh.get("type") != "poly" or not sh.get("verts"):
            continue
        lbl = d.get("label") or ""
        name = gxt.get(joaat(lbl)) if lbl else None

        if "map_regions_10_states" in fn and name:
            ring, bbox = convert_ring(sh["verts"])
            state = {
                "id": d.get("location_hash") or f"0x{joaat(lbl):08x}",
                "name": name,
                "rings": ring,
                "bbox": bbox,
            }
        elif "map_regions_20_counties" in fn and name:
            ring, bbox = convert_ring(sh["verts"])
            counties.append({
                "id": d.get("location_hash") or f"0x{joaat(lbl):08x}",
                "name": name,
                "rings": ring,
                "bbox": bbox,
            })
        elif ("map_regions_30_districts" in fn or "map_regions_40_city_town_rural" in fn) and name:
            ring, bbox = convert_ring(sh["verts"], simplify_over=120)
            cat = "district" if "map_regions_30_districts" in fn else "city_town_rural"
            districts.append({
                "id": d.get("location_hash") or f"0x{joaat(lbl):08x}",
                "name": name,
                "category": cat,
                "rings": ring,
                "bbox": bbox,
            })
        elif "map_regions_50_neighborhoods" in fn and name:
            # The pause map outlines the hovered area; in the reference this is a neighbourhood.
            ring, bbox = convert_ring(sh["verts"])
            neighborhoods.append({
                "id": d.get("location_hash") or f"0x{joaat(lbl):08x}",
                "name": name,
                "rings": ring,
                "bbox": bbox,
            })

    out_path = ROOT / "public" / "data" / "regions.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "state": state,
        "counties": counties,
        "districts": districts,
        "neighborhoods": neighborhoods,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[regions] Wrote state={state['name'] if state else None}, "
        f"{len(counties)} counties, {len(districts)} districts, {len(neighborhoods)} neighborhoods to {out_path}."
    )


if __name__ == "__main__":
    main()
