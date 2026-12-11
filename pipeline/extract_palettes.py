"""Extract official GTA VI 3D map color palettes & zoom config into public/data/palettes.json."""
from __future__ import annotations
import json
import os
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict:
    cfg_path = ROOT / "config.local.json"
    if not cfg_path.exists():
        raise FileNotFoundError(
            f"Missing {cfg_path}. Copy config.example.json to config.local.json and set your local paths."
        )
    return json.loads(cfg_path.read_text(encoding="utf-8"))


def parse_master_palette(pso_path: Path) -> dict[int, tuple[int, int, int, int]]:
    b = pso_path.read_bytes()
    tbl_off = 0x54
    tbl_sz = struct.unpack_from("<I", b, 0x0C)[0]
    palette: dict[int, tuple[int, int, int, int]] = {}
    for i in range((tbl_sz - 12) // 20):
        o = tbl_off + i * 20
        if o + 20 > len(b):
            break
        key = struct.unpack_from("<I", b, o)[0]
        palette[key] = (b[o + 4], b[o + 5], b[o + 6], b[o + 7])
    return palette


def rgba_hex(palette: dict[int, tuple[int, int, int, int]], key: int) -> str:
    r, g, b, a = palette.get(key, (255, 0, 255, 255))
    return f"#{r:02x}{g:02x}{b:02x}"


def rgba_norm(palette: dict[int, tuple[int, int, int, int]], key: int) -> list[float]:
    r, g, b, a = palette.get(key, (255, 0, 255, 255))
    return [round(r / 255.0, 4), round(g / 255.0, 4), round(b / 255.0, 4), round(a / 255.0, 4)]


def ensure_raw_files(cfg: dict, work_dir: Path) -> tuple[Path, Path]:
    sixng = cfg["sixngExe"]
    game = cfg["gameDir"]
    sixng_work = cfg["sixngWorkDir"]

    pso_out = work_dir / "pso" / "data" / "1c2fb000.json"
    if not pso_out.exists():
        print("[palettes] Decoding data.rpf@1c2fb000 PSO...")
        subprocess.run(
            [sixng, "--game", game, "--work", sixng_work, "pso", "data.rpf", "-o", str(work_dir), "--id", "1c2fb000"],
            check=True,
        )

    pal_pso = work_dir / "toc_files" / "data" / "01c2a9000.pso"
    if not pal_pso.exists():
        print("[palettes] Extracting master color palette (01c2a9000.pso) from data.rpf TOC...")
        subprocess.run(
            [sixng, "--game", game, "--work", sixng_work, "toc-extract", "-o", str(work_dir), "data.rpf"],
            check=True,
        )

    return pso_out, pal_pso


def main() -> None:
    cfg = load_config()
    work_dir = ROOT / "work" / "meta"
    work_dir.mkdir(parents=True, exist_ok=True)
    out_dir = ROOT / "public" / "data"
    out_dir.mkdir(parents=True, exist_ok=True)

    pso_path, pal_pso_path = ensure_raw_files(cfg, work_dir)
    palette = parse_master_palette(pal_pso_path)
    minimap_cfg = json.loads(pso_path.read_text(encoding="utf-8"))

    themes_raw = minimap_cfg["objects"]["24de01e311213830"]
    # Theme 0 = pause map (581558678), Theme 1 = radar/minimap (243631552)
    # Within each theme: 7849f6d6 = Night, c274445a = Day
    def build_theme(sub: dict) -> dict:
        rows_hex = []
        rows_rgba = []
        for row in sub["colors"]:
            rows_hex.append([rgba_hex(palette, k) for k in row["colorKeys"]])
            rows_rgba.append([rgba_norm(palette, k) for k in row["colorKeys"]])
        return {
            "fogColor": rgba_hex(palette, sub["fogColor"]),
            "fogColorRgba": rgba_norm(palette, sub["fogColor"]),
            "fogTint": rgba_hex(palette, sub["fogTint"]),
            "fogTintRgba": rgba_norm(palette, sub["fogTint"]),
            "rowsHex": rows_hex,
            "rowsRgba": rows_rgba,
        }

    water_raw = minimap_cfg["objects"]["b200de620ab80bea"][0]
    output = {
        "themes": {
            "night": build_theme(themes_raw[0]["7849f6d6"]),
            "day": build_theme(themes_raw[0]["c274445a"]),
            "radarNight": build_theme(themes_raw[1]["7849f6d6"]),
            "radarDay": build_theme(themes_raw[1]["c274445a"]),
        },
        "waterDepth": {
            "depthThreshold": water_raw["depthThreshold"],
            "night": [rgba_hex(palette, k) for k in water_raw["2c56582a"]],
            "day": [rgba_hex(palette, k) for k in water_raw["c206ef0f"]],
        },
        "worldBounds": {
            "tileSize": 1024.0,
            "cols": 21,
            "rows": 24,
            "width": 21504.0,
            "height": 24576.0,
            "origin": [-14336.0, 13312.0],
        },
    }

    out_path = out_dir / "palettes.json"
    out_path.write_text(json.dumps(output, indent=2), encoding="utf-8")
    print(f"[palettes] Wrote {out_path} ({len(palette)} master colors decoded).")


if __name__ == "__main__":
    main()
