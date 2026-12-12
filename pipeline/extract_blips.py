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


# Building-type code in an interior key (e.g. KY27B_BAR_1) -> (blip sprite, map index tab).
# The codes and sprites are the game's; which code goes with which sprite is read off the
# names (e.g. GUN interiors are Ammu-Nation, Black Eagle, Jackson Firearms ...).
INTERIOR_CODE_BLIPS = {
    "GUN": ("blip_store_gun", "weapons"),
    "BRM": ("blip_store_gun", "weapons"),
    "PWN": ("blip_store_pawn", "weapons"),
    "CLT": ("blip_store_clothes", "customization"),
    "SHO": ("blip_store_clothes", "customization"),
    "TAT": ("blip_store_tattoo", "customization"),
    "HAR": ("blip_store_barber", "customization"),
    "JWL": ("blip_store_jewelry", "customization"),
    "ELC": ("blip_store_electronics", "customization"),
    "DEL": ("blip_store_food", "food"),
    "FFD": ("blip_store_food_takeaway", "food"),
    "LQR": ("blip_store_liquor", "food"),
    "CNV": ("blip_store_convenience", "food"),
    "BAR": ("blip_store_bar", "food"),
    "CLB": ("blip_location_nightclub", "food"),
    "GAS": ("blip_store_gas_station", "vehicles"),
    "MOD": ("blip_store_mod_vehicle", "vehicles"),
    "CSR": ("blip_store_car_showroom", "vehicles"),
    "HNG": ("blip_location_hanger", "vehicles"),
    "MOT": ("blip_location_hotel", "personal"),
    "HOT": ("blip_location_hotel", "personal"),
    "BNK": ("blip_location_bank", "opportunities"),
    "PAY": ("blip_store_loans", "opportunities"),
    "GYM": ("blip_activity_gym", "activities"),
    "POL": ("blip_location_police_station", "exploration"),
}

# Places the game gives a sprite of their own (texture names in textures.rpf@9049010).
NAMED_SPRITES = {
    "LOCATION_RUSTYANCHOR_NAME": "blip_location_bar_rusty_anchor",
    "LOCATION_AJAX_NAME": "blip_location_gym_ajax",
    "LOCATION_NINE1NINE_NAME": "blip_location_nightclub_n1n",
    "LOCATION_THEVAULT_NAME": "blip_location_nightclub_thevault",
    "LOCATION_JACKOFHEARTS_NAME": "blip_location_nightclub_jackhearts",
}


# Blip groups (table d7fc2dbc39101102, names recovered by hash): "store_priority" styles
# (gun, mod, clothes, tattoo, electronics) get the badge and stay icons further out.
BLIP_GROUPS = ["store", "store_priority", "activity", "waypoint", "property"]
BADGE_GROUPS = {"store_priority"}


def load_blip_styles(pso_path: Path, sprite_names: list[str], text: dict[int, str]) -> dict[str, dict]:
    """Blip styles (data.rpf@1c2b9000, table ef169b6900000102), per sprite, following Parent:
    legend name, group, pip (dot) zoom range from table a89be9b0 (sprite blip_store_pip) and the
    colour layers (dee924e6; flags 10 = primary, 08 = secondary) from the palette in 01c2a9000."""
    objs = json.loads(pso_path.read_text(encoding="utf-8"))["objects"]
    spr = {joaat(n): n for n in sprite_names}
    styles = {e["Key"]: e["Item"] for e in objs["ef169b6900000102"]}
    pips = {e["Key"]: [round(e["Item"]["3fb06c40"], 3), round(e["Item"]["793a1f7c"], 3)] for e in objs["a89be9b000000107"]}
    groups = {joaat(n): n for n in BLIP_GROUPS}
    raw = (ROOT / "work" / "meta" / "toc_files" / "data" / "01c2a9000.pso").read_bytes()
    palette = {struct.unpack_from("<I", raw, o)[0]: "#" + raw[o + 4:o + 7].hex() for o in range(0x40, 0x4F28, 20)}

    def chain(key: int):
        depth = 0
        while key in styles and depth < 12:
            yield styles[key]
            key, depth = styles[key]["Parent"], depth + 1

    out: dict[str, dict] = {}
    for key, item in styles.items():
        sprite = next((spr[c["Value"]] for c in item["18526e8a"]
                       if c.get("_struct") == "7c8747c8" and c.get("Value") in spr), None)
        if not sprite or sprite in out:
            continue
        info = {"legend": "", "group": "", "pip": None, "primary": "", "secondary": "",
                "scale": None, "scaleRamp": None}
        for st in chain(key):
            for c in st["18526e8a"]:
                kind = c.get("_struct")
                if not info["legend"]:
                    info["legend"] = next((text[v] for v in c.values() if isinstance(v, int) and v in text), "")
                if kind == "7d76defe" and not info["group"]:
                    info["group"] = groups.get(c["Value"], "")
                elif kind == "bc99cbff" and info["scale"] is None:
                    # Base blip scale; the five other floats are per-map overrides (0 = use Value),
                    # which map is which slot is unknown, so they are kept raw.
                    info["scale"] = [round(c[k], 3) for k in
                                     ("Value", "085f5980", "733c1f93", "857f5ef7", "9ef99826", "a59a6b5e")]
                elif kind == "3b62c448" and info["scaleRamp"] is None:
                    # MinScale..MaxScale between two thresholds (12c0a285, 2a6d5dd1); driver unknown.
                    info["scaleRamp"] = [c["12c0a285"], c["2a6d5dd1"], round(c["MinScale"], 3), round(c["MaxScale"], 3)]
                elif kind == "222638ac" and info["pip"] is None:
                    info["pip"] = pips.get(c["c5b87091"])
                elif kind == "dee924e6":
                    slot = {"10": "primary", "08": "secondary"}.get(c["LayerFlags"])
                    if slot and not info[slot]:
                        info[slot] = palette.get(c["Value"], "")
        out[sprite] = info
    return out


def load_interior_names(cfg: dict) -> list[tuple[str, str, list[float]]]:
    """common.rpf's GameShape__Data__LocationNameLoopkup, InteriorNames: (key, label, pos)."""
    import re
    out_dir = ROOT / "work" / "common_raw"
    if not out_dir.exists():
        print("[blips] Extracting common.rpf...")
        subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"],
                        "extract", "common.rpf", "-o", str(out_dir)], check=True)
    xml = next(
        t for f in out_dir.rglob("*.xml")
        if "LocationNameLoopkup" in (t := f.read_text(encoding="utf-8", errors="ignore"))[:300]
    )
    sec = xml[xml.index("<InteriorNames>"):xml.index("</InteriorNames>")]
    rows = []
    for key, body in re.findall(r'<Item key="([^"]+)">(.*?)\n      </Item>', sec, re.S):
        for label, x, y, z in re.findall(
            r'<Name>(\w+)</Name>\s*<Pos x="([-\d.]+)" y="([-\d.]+)" z="([-\d.]+)"', body
        ):
            rows.append((key, label, [float(x), float(y), float(z)]))
    return rows


# --- Descriptions -----------------------------------------------------------------------
# The game's description label is the name label + "_DESC" (e.g. X -> X_DESC). Labels are
# only stored as joaat hashes, so pair them by running joaat backwards: strip "_DESC" from a
# hash's pre-finalisation state and look for a hash whose state is the same.
_M = 0xFFFFFFFF


def _unxorshr(h: int, k: int) -> int:
    r = h
    for _ in range(32 // k + 1):
        r = h ^ (r >> k)
    return r & _M


_INV9, _INV15, _INV10 = pow(9, -1, 1 << 32), pow(1 + (1 << 15), -1, 1 << 32), pow(1025, -1, 1 << 32)


def _joaat_unfinal(h: int) -> int:
    h = (h * _INV15) & _M
    h = _unxorshr(h, 11)
    return (h * _INV9) & _M


def _joaat_peel(state: int, suffix: str) -> int:
    for b in reversed(suffix.lower().encode()):
        state = _unxorshr(state, 6)
        state = (state * _INV10) & _M
        state = (state - b) & _M
    return state


def description_pairs(text: dict[int, str]) -> dict[int, int]:
    """name hash -> description hash, for every X / X_DESC pair in the text table."""
    by_state = {_joaat_unfinal(h): h for h in text}
    pairs: dict[int, int] = {}
    for h in text:
        name = by_state.get(_joaat_peel(_joaat_unfinal(h), "_DESC"))
        if name is not None and name != h:
            pairs[name] = h
    return pairs


def map_menu_script_labels(cfg: dict) -> set[int]:
    """Text labels the map menu script uses. The pause map's tooltip card is filled by script
    (UiTooltipCardDataProvider); compiled scripts are the resources of
    pack/story000/story000_script.rpf that only its table of contents lists (`sixng toc-extract`).
    Each holds a sorted table of the text-label hashes it uses. The map menu script is the one
    that uses the event channel MAP_MENU. The table isn't 4-aligned, so this returns the u32 at
    every byte offset: a superset of its labels."""
    out_dir = ROOT / "work" / "story_script_toc"
    if not out_dir.exists():
        print("[blips] Extracting story scripts (story000_script.rpf, by table of contents)...")
        subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"], "--quiet",
                        "toc-extract", "pack/story000/story000_script.rpf", "-o", str(out_dir)], check=True)
    channel = joaat("MAP_MENU").to_bytes(4, "little")
    scripts = [b for f in sorted(out_dir.rglob("*.rsc")) if channel in (b := f.read_bytes())]
    if len(scripts) != 1:
        print(f"[blips] map menu script: expected 1 script using MAP_MENU, found {len(scripts)}")
        return set()
    b = scripts[0]
    return {int.from_bytes(b[o:o + 4], "little") for o in range(len(b) - 3)}


def attach_descriptions(pois: list[dict], text: dict[int, str], script_labels: set[int] | None = None) -> int:
    """Give POIs the game's description. Order: the POI's own label, then a branch name
    "Name - Area" whose area label (labels.json) is nearest, then an exact name match when
    every match agrees. Branch matches also take the branch's full name, as the game's card.
    Last, for a named interior: its full name, as the card shows it (blip "Richardson Jewelry",
    card "Richardson Jewelry & Diamonds"): the one name with a description that extends the
    POI's name and that the map menu script uses (script_labels)."""
    pairs = description_pairs(text)
    by_name: dict[str, list[int]] = {}
    for h in pairs:
        by_name.setdefault(text[h], []).append(h)
    labels_path = ROOT / "public" / "data" / "labels.json"
    areas: dict[str, list[tuple[float, float]]] = {}
    if labels_path.exists():
        raw = json.loads(labels_path.read_text(encoding="utf-8"))
        for lab in raw.get("labels", raw) if isinstance(raw, dict) else raw:
            areas.setdefault(lab["name"].lower(), []).append((lab["ragePos"][0], lab["ragePos"][1]))

    def area_dist(area: str, x: float, y: float) -> float:
        pts = areas.get(area.lower())
        return min(((px - x) ** 2 + (py - y) ** 2) ** 0.5 for px, py in pts) if pts else 1e12

    done = 0
    for p in pois:
        desc = ""
        label = p.pop("label", None)
        if label and joaat(label) in pairs:
            desc = text[pairs[joaat(label)]]
        if not desc:
            prefix = p["name"] + " - "
            branches = [(n, hs) for n, hs in by_name.items() if n.startswith(prefix)]
            if branches:
                x, y = p["ragePos"][0], p["ragePos"][1]
                best, hs = min(branches, key=lambda b: area_dist(b[0][len(prefix):], x, y))
                if area_dist(best[len(prefix):], x, y) < 1500:
                    descs = {text[pairs[h]] for h in hs}
                    if len(descs) == 1:
                        desc = descs.pop()
                        p["name"] = best
        if not desc and p["name"] in by_name:
            descs = {text[pairs[h]] for h in by_name[p["name"]]}
            if len(descs) == 1:
                desc = descs.pop()
        if not desc and label and script_labels:
            prefix = p["name"] + " "
            full = [(n, hs) for n, hs in by_name.items() if n.startswith(prefix)
                    and not n.startswith(p["name"] + " - ") and any(h in script_labels for h in hs)]
            if len(full) == 1:
                descs = {text[pairs[h]] for h in full[0][1] if h in script_labels}
                if len(descs) == 1:
                    desc = descs.pop()
                    p["name"] = full[0][0]
        if desc:
            p["description"] = desc
            done += 1
    return done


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
        "legend": "",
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

    # 3. Named interiors (shops, bars, hotels ...) from common.rpf, typed by their key's code.
    import re
    added = 0
    for key, label, rage in load_interior_names(cfg):
        m = re.match(r"[A-Z0-9]+_([A-Z]{3})_", key)
        name = gxt.get(joaat(label))
        if not m or m.group(1) not in INTERIOR_CODE_BLIPS or not name or name == "INVALID":
            continue
        sprite, tab = INTERIOR_CODE_BLIPS[m.group(1)]
        sprite = NAMED_SPRITES.get(label, sprite)
        dedup_key = (name, round(rage[0] / 50), round(rage[1] / 50))
        if dedup_key in seen_poi:
            continue
        seen_poi.add(dedup_key)
        # A named mod shop replaces the unnamed modshops/ node at the same place.
        pois[:] = [p for p in pois if not (p["category"] == "modshop" and p["name"] == "Mod Shop"
                   and abs(p["ragePos"][0] - rage[0]) < 60 and abs(p["ragePos"][1] - rage[1]) < 60)
                   or sprite != "blip_store_mod_vehicle"]
        pois.append(make_poi(f"int_{key.lower()}_{added}", name, m.group(1).lower(), tab, sprite + ".png", colors["COLOR_WHITE"], rage))
        pois[-1]["label"] = label
        added += 1

    # Legend names and sprite files for every POI.
    sprite_names = [f.stem for f in raw_dir.glob("blip_*.png")]
    styles = load_blip_styles(ROOT / "work" / "meta" / "pso" / "data" / "1c2b9000.json", sprite_names, gxt)
    for p in pois:
        stem = p["sprite"][:-4]
        generic = INTERIOR_CODE_BLIPS.get(p["category"].upper(), ("",))[0]
        info = next((styles[k] for k in (stem, stem.replace("blip_ambient_", "blip_"),
                     stem.replace("blip_", "blip_ambient_", 1), generic) if k in styles), {})
        p["legend"] = info.get("legend", "")
        p["group"] = info.get("group", "")
        p["badge"] = info.get("group") in BADGE_GROUPS
        if info.get("pip"):
            p["pip"] = info["pip"]
        if info.get("primary"):
            p["color"] = info["primary"]
        if info.get("secondary"):
            p["color2"] = info["secondary"]
        if info.get("scale"):
            p["scale"] = info["scale"]
        if info.get("scaleRamp"):
            p["scaleRamp"] = info["scaleRamp"]
        src = raw_dir / p["sprite"]
        if src.exists() and not (out_blips / p["sprite"]).exists():
            shutil.copy2(src, out_blips / p["sprite"])
            copied += 1
    for extra in ("blip_store_pip", "blip_location_bg", "blip_location_bg_tail"):
        shutil.copy2(raw_dir / f"{extra}.png", out_blips / f"{extra}.png")
    print(f"[blips] Added {added} named interiors; {sum(1 for p in pois if p['legend'])} POIs have a game legend.")

    print(f"[blips] {attach_descriptions(pois, gxt, map_menu_script_labels(cfg))} POIs have a game description.")

    # One entry per id (map_locations_poi lists some places twice).
    unique: dict[str, dict] = {}
    for p in pois:
        unique.setdefault(p["id"], p)
    pois = list(unique.values())

    out_pois = ROOT / "public" / "data" / "pois.json"
    out_pois.write_text(json.dumps({"pois": pois}, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[blips] Copied {copied} blip PNGs to {out_blips}.")
    print(f"[blips] Wrote {len(pois)} POIs (counts={counts}, vcia={1 if vcia_points else 0}) to {out_pois}.")


if __name__ == "__main__":
    main()
