"""Extract official GTA VI blip icons (textures.rpf@9049010) and static world POIs into public/data/blips/ & pois.json."""
from __future__ import annotations
import json
import shutil
import struct
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CURATED_BLIPS = [
    # 10 official Map Index tab icons
    "blip_index_activities.png",
    "blip_index_customization.png",
    "blip_index_exploration.png",
    "blip_index_food.png",
    "blip_index_opportunities.png",
    "blip_index_personal.png",
    "blip_index_pip.png",
    "blip_index_story.png",
    "blip_index_vehicles.png",
    "blip_index_weapons.png",
    # Landmarks / Exploration / Law
    "blip_ambient_landmark.png",
    "blip_discoverables.png",
    "blip_location_monument.png",
    "blip_location_police_station.png",
    "blip_location_prison.png",
    "blip_location_gang_hideout.png",
    # Properties / Safehouses / Hotels
    "blip_house.png",
    "blip_penthouse.png",
    "blip_garage.png",
    "blip_garage_purchased.png",
    "blip_ambient_house.png",
    "blip_ambient_garage.png",
    "blip_location_storage.png",
    "blip_location_hotel.png",
    "blip_location_resort.png",
    # Transit / Aviation / Marine
    "blip_location_hanger.png",
    "blip_location_helipad.png",
    "blip_location_dock.png",
    "blip_location_ferry.png",
    "blip_location_train_station.png",
    "blip_location_bus_stop.png",
    "blip_boat_hire.png",
    # Weapons / Vehicles / Modshops
    "blip_store_gun.png",
    "blip_store_gun_range.png",
    "blip_store_pawn.png",
    "blip_store_paynspray.png",
    "blip_store_custom_autos.png",
    "blip_store_car_showroom.png",
    "blip_store_car_wash.png",
    "blip_store_gas_station.png",
    "blip_store_mod_vehicle.png",
    # Food / Clubs / Bars / Retail / Customization
    "blip_store_bar.png",
    "blip_location_nightclub.png",
    "blip_location_strip_club.png",
    "blip_store_food.png",
    "blip_store_food_takeaway.png",
    "blip_store_food_drivethru.png",
    "blip_store_deli.png",
    "blip_store_convenience.png",
    "blip_store_liquor.png",
    "blip_store_barber.png",
    "blip_store_tattoo.png",
    "blip_store_clothes.png",
    "blip_store_jewelry.png",
    "blip_store_electronics.png",
    "blip_store_flea.png",
    "blip_store_mall.png",
    "blip_location_bank.png",
    # Activities / Racing
    "blip_activity_fishing.png",
    "blip_activity_hunting.png",
    "blip_activity_golf.png",
    "blip_activity_gym.png",
    "blip_activity_kayak.png",
    "blip_activity_basketball.png",
    "blip_activity_pool.png",
    "blip_activity_racing.png",
    "blip_activity_dirt_racing.png",
    "blip_activity_mudclub.png",
    "blip_activity_base_jump.png",
    "blip_activity_stunt_jump.png",
    "blip_activity_airboat_tour.png",
    "blip_activity_boat_tour.png",
    "blip_activity_shooting_range.png",
]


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


def load_pso_colors(pso_path: Path) -> dict[str, str]:
    raw = pso_path.read_bytes()
    by_hash: dict[int, str] = {}
    for off in range(0x0040, min(0x4F28, len(raw) - 20), 20):
        tok = struct.unpack_from("<I", raw, off)[0]
        r, g, b, _ = struct.unpack_from("4B", raw, off + 4)
        by_hash[tok] = f"#{r:02x}{g:02x}{b:02x}"
    tokens = [
        "COLOR_WHITE",
        "COLOR_PURE_WHITE",
        "COLOR_SHOP_ICON_NEW",
        "COLOR_NET_PLAYER1",
        "COLOR_FRIENDLY",
        "COLOR_ENEMY",
        "COLOR_WAYPOINT",
        "COLOR_MISSION",
        "COLOR_OBJECTIVE",
    ]
    return {t: by_hash.get(joaat(t), "#ffffff") for t in tokens}


def load_english_text_table(meta_dir: Path) -> dict[int, str]:
    text_json = meta_dir / "text" / "data" / "19be010.json"
    raw = json.loads(text_json.read_text(encoding="utf-8"))
    src = raw.get("strings", raw.get("entries", raw))
    return {int(k, 16): v for k, v in src.items() if isinstance(v, str)}


def ensure_blip_textures(cfg: dict) -> Path:
    tex_work = ROOT / "work" / "tex_work"
    tex_work.mkdir(parents=True, exist_ok=True)
    if not (tex_work / "index" / "textures.json").exists():
        print("[blips] Indexing textures.rpf into work/tex_work...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", str(tex_work),
                "index", "textures.rpf",
            ],
            check=True,
        )

    blips_raw = ROOT / "work" / "blips_raw"
    raw_dir = blips_raw / "textures" / "textures" / "blip_vehicle_brand_nagasaki_marine_9049010"
    if not raw_dir.exists() or len(list(raw_dir.glob("blip_*.png"))) < 100:
        print("[blips] Extracting textures.rpf@9049010...")
        subprocess.run(
            [
                cfg["sixngExe"],
                "--game", cfg["gameDir"],
                "--work", str(tex_work),
                "extract", "textures.rpf",
                "--id", "textures.rpf@9049010",
                "-o", str(blips_raw),
            ],
            check=True,
        )
    return raw_dir


def classify_poi_label(label: str, colors: dict[str, str]) -> tuple[str, str, str, str]:
    """Return (category, tab, sprite, color) for a map_locations_poi label."""
    u = label.upper()
    if "FLEA" in u:
        return ("market", "customization", "blip_store_flea.png", colors["COLOR_SHOP_ICON_NEW"])
    if any(k in u for k in ("MALL", "PLAZA", "SHOPPING", "MARKET", "CENTER")):
        if "CIVIC_CENTER" in u:
            return ("landmark", "exploration", "blip_ambient_landmark.png", colors["COLOR_WHITE"])
        return ("mall", "customization", "blip_store_mall.png", colors["COLOR_SHOP_ICON_NEW"])
    if any(k in u for k in ("HOTEL", "MOTEL", "RESORT", "RELAX", "RESIDENCES", "ROOM_701")):
        return ("hotel", "personal", "blip_location_hotel.png", colors["COLOR_FRIENDLY"])
    if any(k in u for k in ("CAFE", "ALDERNEYJOES")):
        return ("food", "food", "blip_store_food.png", colors["COLOR_SHOP_ICON_NEW"])
    if any(k in u for k in ("RACEWAY", "SPEEDWAY", "GO_KARTING")):
        return ("racing", "activities", "blip_activity_racing.png", colors["COLOR_WAYPOINT"])
    if "WRESTLING" in u:
        return ("activity", "activities", "blip_activity_gym.png", colors["COLOR_WAYPOINT"])
    if "PRISON" in u:
        return ("law", "exploration", "blip_location_prison.png", colors["COLOR_ENEMY"])
    return ("landmark", "exploration", "blip_ambient_landmark.png", colors["COLOR_WHITE"])


def bbox_center(bb: list[list[float]]) -> list[float]:
    return [
        0.5 * (bb[0][0] + bb[1][0]),
        0.5 * (bb[0][1] + bb[1][1]),
        0.5 * (bb[0][2] + bb[1][2]),
    ]


def make_poi(
    poi_id: str,
    name: str,
    category: str,
    tab: str,
    sprite: str,
    color: str,
    rage_xyz: list[float],
) -> dict:
    rx, ry, rz = rage_xyz
    return {
        "id": poi_id,
        "name": name,
        "category": category,
        "tab": tab,
        "sprite": sprite,
        "color": color,
        "pos": [round(rx, 2), round(rz, 2), round(-ry, 2)],
        "ragePos": [round(rx, 2), round(ry, 2), round(rz, 2)],
    }


def main() -> None:
    cfg = load_config()
    raw_dir = ensure_blip_textures(cfg)

    out_blips = ROOT / "public" / "data" / "blips"
    out_blips.mkdir(parents=True, exist_ok=True)
    copied = 0
    for fname in CURATED_BLIPS:
        src = raw_dir / fname
        if src.exists():
            shutil.copy2(src, out_blips / fname)
            copied += 1

    colors = load_pso_colors(ROOT / "work" / "meta" / "toc_files" / "data" / "01c2a9000.pso")
    gxt = load_english_text_table(ROOT / "work" / "meta")
    gs_dir = ROOT / "work" / "gameshapes" / "gameshapes"

    pois: list[dict] = []
    seen_poi: set[tuple[str, int, int]] = set()

    # 1. map_locations_poi from locations.jsonl
    loc_path = gs_dir / "locations.jsonl"
    for idx, line in enumerate(loc_path.read_text(encoding="utf-8").splitlines()):
        if not line.strip():
            continue
        d = json.loads(line)
        fn = d.get("filename") or ""
        if "map_locations_poi" not in fn:
            continue
        lbl = d.get("label") or ""
        bb = d.get("bbox")
        if not lbl or not bb:
            continue
        name = gxt.get(joaat(lbl))
        if not name:
            continue
        center = bbox_center(bb)
        dedup_key = (name, round(center[0] / 50), round(center[1] / 50))
        if dedup_key in seen_poi:
            continue
        seen_poi.add(dedup_key)
        cat, tab, sprite, color = classify_poi_label(lbl, colors)
        pois.append(make_poi(f"poi_{d.get('location_hash') or idx}", name, cat, tab, sprite, color, center))

    # 2. modshops, fishinghotspots, huntingzones, police_stations, vci_airport from nodes.jsonl
    nodes_path = gs_dir / "nodes.jsonl"
    vcia_points: list[list[float]] = []
    counts = {"modshop": 0, "fishing": 0, "hunting": 0, "police": 0}

    with nodes_path.open("r", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            if not line.strip():
                continue
            d = json.loads(line)
            fn = d.get("filename") or ""
            node = d.get("node") or {}
            bb = node.get("bbox")
            if not bb:
                continue
            center = bbox_center(bb)

            if "modshops/" in fn:
                counts["modshop"] += 1
                pois.append(make_poi(
                    f"modshop_{counts['modshop']}",
                    "Mod Shop",
                    "modshop",
                    "vehicles",
                    "blip_store_mod_vehicle.png",
                    colors["COLOR_NET_PLAYER1"],
                    center,
                ))
            elif "fishinghotspots/" in fn:
                counts["fishing"] += 1
                pois.append(make_poi(
                    f"fishing_{counts['fishing']}",
                    "Fishing Hotspot",
                    "fishing",
                    "activities",
                    "blip_activity_fishing.png",
                    colors["COLOR_WAYPOINT"],
                    center,
                ))
            elif "huntingzones/" in fn:
                counts["hunting"] += 1
                pois.append(make_poi(
                    f"hunting_{counts['hunting']}",
                    "Hunting Zone",
                    "hunting",
                    "activities",
                    "blip_activity_hunting.png",
                    colors["COLOR_WAYPOINT"],
                    center,
                ))
            elif "police_stations/" in fn:
                counts["police"] += 1
                pois.append(make_poi(
                    f"police_{counts['police']}",
                    "Police Station",
                    "law",
                    "exploration",
                    "blip_location_police_station.png",
                    colors["COLOR_FRIENDLY"],
                    center,
                ))
            elif "vci_airport" in fn:
                vcia_points.append(center)

    if vcia_points:
        n = len(vcia_points)
        avg = [
            sum(p[0] for p in vcia_points) / n,
            sum(p[1] for p in vcia_points) / n,
            sum(p[2] for p in vcia_points) / n,
        ]
        pois.append(make_poi(
            "vcia_airport",
            "Vice City International Airport",
            "airport",
            "vehicles",
            "blip_location_hanger.png",
            colors["COLOR_FRIENDLY"],
            avg,
        ))

    out_pois = ROOT / "public" / "data" / "pois.json"
    out_pois.write_text(json.dumps({"pois": pois}, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[blips] Copied {copied} blip PNGs to {out_blips}.")
    print(f"[blips] Wrote {len(pois)} POIs (counts={counts}, vcia={1 if vcia_points else 0}) to {out_pois}.")


if __name__ == "__main__":
    main()
