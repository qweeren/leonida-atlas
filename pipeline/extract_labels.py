"""Extract all 137 official GTA VI 3D map labels + localized English text via SixNG text tables."""
from __future__ import annotations
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def load_english_text_table(cfg: dict, work_dir: Path) -> dict[int, str]:
    text_json = work_dir / "text" / "data" / "19be010.json"
    if not text_json.exists():
        print("[labels] Extracting English text table (data.rpf@19be010)...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", cfg["sixngWorkDir"],
                "text", "data.rpf",
                "-o", str(work_dir),
                "--only", "19be010",
            ],
            check=True,
        )
    raw = json.loads(text_json.read_text(encoding="utf-8"))
    # Handle either {"entries": {"hex": "text"}} or {"hex": "text"} or list format
    mapping: dict[int, str] = {}
    if isinstance(raw, dict):
        src = raw.get("entries", raw.get("strings", raw))
        if isinstance(src, dict):
            for k, v in src.items():
                if isinstance(v, str):
                    try:
                        mapping[int(k, 16) if not k.isdigit() else int(k, 16)] = v
                    except ValueError:
                        pass
        elif isinstance(src, list):
            for item in src:
                if isinstance(item, dict) and "hash" in item and "text" in item:
                    h = item["hash"]
                    mapping[int(h, 16) if isinstance(h, str) else int(h)] = item["text"]
    return mapping


def main() -> None:
    cfg = load_config()
    work_dir = ROOT / "work" / "meta"
    pso_path = work_dir / "pso" / "data" / "1c2fb000.json"
    if not pso_path.exists():
        raise FileNotFoundError("Run extract_palettes.py first to decode 1c2fb000.json.")

    minimap_cfg = json.loads(pso_path.read_text(encoding="utf-8"))
    gxt = load_english_text_table(cfg, work_dir)
    print(f"[labels] Loaded {len(gxt)} English strings from data.rpf@19be010.")

    zoom_tiers: dict[int, tuple[float, float]] = {}
    for item in minimap_cfg["objects"].get("11f6827d00000100", []):
        zoom_tiers[item["Key"]] = (
            float(item["Item"]["e24cbe33"]),
            float(item["Item"]["ddef1565"]),
        )

    STYLE_NAMES = {
        4190834021: "state",
        2593326049: "county",
        1476648188: "region",
        2247380414: "city",
        239399568: "town",
        2132380718: "island",
        878673886: "district",
        78689837: "landmark",
        2253699734: "ocean",
        1195976881: "waterway",
    }

    labels = []
    missing = 0
    for item in minimap_cfg["objects"].get("caa125cfd4b18146", []):
        name_hash = int(item["7a05524a"])
        style_hash = int(item["6c2ae706"])
        zoom_key = int(item["7c624548"])
        wx, wy, wz = item["WorldPosition"]
        text = gxt.get(name_hash)
        if not text:
            missing += 1
            continue
        zmin, zmax = zoom_tiers.get(zoom_key, (0.01, 0.25))
        labels.append({
            "id": f"0x{name_hash:08x}",
            "name": text,
            "category": STYLE_NAMES.get(style_hash, "landmark"),
            "ragePos": [round(wx, 2), round(wy, 2), round(wz, 2)],
            "pos": [round(wx, 2), round(wz, 2), round(-wy, 2)],
            "minZoom": round(zmin, 4),
            "maxZoom": round(zmax, 4),
            "priority": bool(item.get("5ec9c82c", False)),
        })

    dedup = []
    seen = set()
    for lb in labels:
        key = (lb["name"], round(lb["pos"][0] / 50), round(lb["pos"][2] / 50))
        if key not in seen:
            seen.add(key)
            dedup.append(lb)

    out_path = ROOT / "public" / "data" / "labels.json"
    out_path.write_text(json.dumps({"labels": dedup}, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[labels] Wrote {len(dedup)} official Leonida map labels ({missing} unresolved) to {out_path}.")


if __name__ == "__main__":
    main()
