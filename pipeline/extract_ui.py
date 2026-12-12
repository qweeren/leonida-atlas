"""Decode the game's UI definitions (fwui prefabs, screens, styles) to readable XML.

GTA VI's UI lives in data.rpf as RBF0 binary-XML files (prefabs like
map_scripted/controls/tooltip_card). This dumps them with SixNG and converts each to
XML in work/ui/xml/, named after its <Id> when it has one, so the app's UI can be built
from the game's own layout, styles and fonts instead of being designed.

RBF0 as used here:
  "RBF0" FB FF 01 00, then tokens of (descriptor u8, type u8):
    FF FF            close element
    FD FF len:u32    text of the open element (UTF-8, NUL-terminated)
    idx type         if idx == number of names so far, a new name follows (len:u16, bytes)
      type 0x00  element: u32 (unused), attr count u16, then attrs as (idx, type, value)
      type 0x10  int64      0x20 true    0x30 false
      type 0x40  double     0x50 3 doubles    0x60 string (len:u16, bytes)
"""
from __future__ import annotations

import json
import re
import struct
import subprocess
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

ROOT = Path(__file__).resolve().parent.parent
UI_DIR = ROOT / "work" / "ui"


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def rbf_to_xml(b: bytes) -> str:
    if b[:6] != b"RBF0\xfb\xff":
        raise ValueError("not an RBF0 (fb ff) file")
    p = 8
    names: list[str] = []
    out: list[str] = []
    stack: list[str] = []

    def name_for(i: int) -> str:
        nonlocal p
        if i == len(names):
            ln = struct.unpack_from("<H", b, p)[0]
            p += 2
            names.append(b[p:p + ln].decode("latin1"))
            p += ln
        return names[i]

    def value(t: int) -> str:
        nonlocal p
        if t == 0x10:
            p += 8
            return str(struct.unpack_from("<q", b, p - 8)[0])
        if t == 0x20:
            return "true"
        if t == 0x30:
            return "false"
        if t == 0x40:
            p += 8
            return f"{struct.unpack_from('<d', b, p - 8)[0]:g}"
        if t == 0x50:
            p += 24
            return " ".join(f"{v:g}" for v in struct.unpack_from("<3d", b, p - 24))
        if t == 0x60:
            ln = struct.unpack_from("<H", b, p)[0]
            p += 2 + ln
            return b[p - ln:p].decode("utf-8", "replace")
        raise ValueError(f"unknown value type {t:#x} at {p}")

    text_open = False
    while p < len(b):
        i, t = b[p], b[p + 1]
        p += 2
        if (i, t) == (0xFF, 0xFF):
            if not stack:
                break
            n = stack.pop()
            if text_open:
                out[-1] += f"</{n}>"
                text_open = False
            else:
                out.append("  " * len(stack) + f"</{n}>")
            if not stack:
                break
            continue
        if (i, t) == (0xFD, 0xFF):
            ln = struct.unpack_from("<I", b, p)[0]
            raw = b[p + 4:p + 4 + ln].rstrip(b"\0")
            p += 4 + ln
            try:
                out[-1] += escape(raw.decode("utf-8"))
            except UnicodeDecodeError:
                out[-1] += "hex:" + raw.hex()
            text_open = True
            continue
        text_open = False
        name = name_for(i)
        if t == 0:
            _, nattr = struct.unpack_from("<IH", b, p)
            p += 6
            attrs = []
            for _ in range(nattr):
                ai, at = b[p], b[p + 1]
                p += 2
                an = name_for(ai)
                attrs.append(f"{an}={quoteattr(value(at))}")
            out.append("  " * len(stack) + f"<{name}" + "".join(" " + a for a in attrs) + ">")
            stack.append(name)
        else:
            out.append("  " * len(stack) + f"<{name} value={quoteattr(value(t))} />")
    # Collapse empty elements: <X>\n</X> -> <X />
    return re.sub(r"<(\w+)([^>\n]*)>\n\s*</\1>", r"<\1\2 />", "\n".join(out)) + "\n"


# --- Styles -----------------------------------------------------------------------------------
# Style sheet: PSO data.rpf@1c33f000, table ea4068ebebbc845f. Entry: 9d86e860 = joaat(style name),
# 6fa8e478 = variants by 7c3938a2 (size class; 1 = default, 3/4 = larger UI text settings).
# Property structs: 817f7129 text, 6909ec99 fill (2b97ae60: solid b9ff6d54 or gradient cb35f060),
# 50465cd1 stroke, 8eb3d397 layout params. Colours are joaat(COLOR_*) into the palette 01c2a9000.
APP_STYLES = [
    "TOOLTIP_CARD_HORIZONTAL_GRADIENT", "TOOLTIP_CARD_LAYOUT_PARAMS", "MENU_SUBHEADER",
    "HUD_TOOLTIP_CARD_TEXT", "MENU_TEXT_NEUTRAL_ENABLED", "MAP_CROSSHAIR_TEXTURE",
    # Pause menu header (SCRN_Main > SFZ_Tabs): background, tab text, active-tab underline.
    "HEADER_TAB_GROUP_BACKGROUND_GRADIENT", "HEADER_TAB_ACTIVE", "HEADER_TAB_INACTIVE",
    "DIVIDER_THEME_GRADIENT_CENTRAL",
    # Map index filter rail (SP_Filter_Toolbar > filter_toolbar_item): RECT_Filter_Background.
    "BLADE_PANEL_BACKGROUND_GRADIENT",
    # Pause map prompt strip (notification_input_prompt: PROMPT_STRIP_ENTRY row, label, icon) and the
    # header clock (SFZ_Tabs > VB_TopLeft > PRE_Clock).
    "PROMPT_STRIP_ENTRY", "BUTTON_PROMPT_TEXT_NEUTRAL_ENABLED", "BUTTON_PROMPT_TEXT_NEUTRAL_DISABLED",
    "BUTTON_PROMPT_ICON_ENABLED", "BUTTON_PROMPT_ICON_DISABLED", "OVERLAY_CLOCK",
]

# Style conversions (uiBehaviorStyledState SourceID "<registry>+<name>"): PSO data.rpf@1c330000,
# table 6c14946800000100, Key = joaat(SourceID), Item 90130782 holds one style hash per state:
# eae4e11a (the item's default state), d54a5b42 (selected: the filter rail's selected tab in the
# F6 captures) and c97b06e0 (a third state, not seen in the captures). Written as "<SourceID>/<state>".
APP_CONVERSIONS = ["map+filter_toolbar_highlight", "map+filter_toolbar_icon_highlight"]


# Text keys of the pause menu header tabs (SFZ_Tabs > STACK_TabGroups > TXT_Tab), in order.
APP_TEXT = ["PLYRM_TAB_CHAR", "PLYRM_TAB_MAP", "PLYRM_TAB_BRIEF", "PLYRM_TAB_PROG"]

# Pause map prompt labels, by text hash (key names unknown): the hints of the map screen's
# uiScreenHotkeyBehavior items (IB_RESETMAPCAM, IB_USE3DMAP / IB_USE2DMAP, IB_ADD_PLAYER_MARKER,
# IB_WAYPOINT). "Set Destination" has seven keys with the same text; any one serves.
APP_TEXT_HASHES = {"MAP_PROMPT_RECENTER": 0xF856BACA, "MAP_PROMPT_3D_VIEW": 0x617FBFB9,
                   "MAP_PROMPT_2D_VIEW": 0xF455E0A9, "MAP_PROMPT_ADD_MARKER": 0x9935D913,
                   "MAP_PROMPT_REMOVE_MARKER": 0x4D206FDA, "MAP_PROMPT_SET_DESTINATION": 0x2A08F9DC}


def joaat(s: str) -> int:
    h = 0
    for c in s.lower().encode():
        h = (h + c) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    return (h + (h << 15)) & 0xFFFFFFFF


def resolve_styles(names: list[str], hashes: dict[str, int] | None = None) -> dict:
    sheet = json.loads((ROOT / "work" / "meta" / "pso" / "data" / "1c33f000.json").read_text(encoding="utf-8"))
    by_hash = {e["9d86e860"]: e for e in sheet["objects"]["ea4068ebebbc845f"]}
    raw = (ROOT / "work" / "meta" / "toc_files" / "data" / "01c2a9000.pso").read_bytes()
    palette = {struct.unpack_from("<I", raw, o)[0]: "#" + raw[o + 4:o + 7].hex() for o in range(0x40, 0x4F28, 20)}
    fontmap = json.loads((ROOT / "public" / "fonts" / "fontmap.json").read_text(encoding="utf-8"))
    font_ids = {joaat(k): v["regular"] for k, v in fontmap.items()}
    bold_ids = {joaat(k): v["bold"] for k, v in fontmap.items()}  # face the text markup ~b~ switches to

    def colour(c: dict) -> dict:
        return {"color": palette.get(c["Color"], "#ff00ff"), "alpha": c["Alpha"] / 100}

    out = {}
    for name in names:
        e = by_hash.get((hashes or {}).get(name, joaat(name)))
        if not e:
            print(f"[ui] style {name} not found")
            continue
        variant = min(e["6fa8e478"], key=lambda v: v["7c3938a2"])
        st: dict = {}
        for pr in variant["Properties"]:
            kind = pr.get("_struct")
            if kind == "817f7129":
                st["text"] = {"font": font_ids.get(pr["4f77c288"], ""), "bold": bold_ids.get(pr["4f77c288"], ""), "size": pr["PointSize"],
                              "tracking": round(pr["5783f24c"], 3), "leading": pr["2baed8c4"],
                              "maxLines": pr["b3ca61a2"], "wrap": bool(pr["8c176b32"]),
                              "ellipsis": chr(pr["42ab6841"]) if pr["42ab6841"] not in (0, 65535) else ""}
            elif kind == "6909ec99":
                f = pr["2b97ae60"]
                if f.get("_struct") == "cb35f060":
                    st["gradient"] = {"rotation": f["Rotation"],
                                      "stops": [{**colour(s), "ratio": s["Ratio"]} for s in f["b90290fe"]]}
                else:
                    st["fill"] = colour(f)
            elif kind == "50465cd1":
                st["stroke"] = {**colour(pr["2b97ae60"]), "thickness": pr["Thickness"]}
            elif kind == "f2aa5c5c" and pr["4374abeb"] != "0000000000000000":
                st["texture"] = pr["4374abeb"]  # 64-bit id in data/ttdb/ui/ttdb_ui.ttpf
            elif kind == "8eb3d397":
                big = 3.0e38
                st["layout"] = {k: v for k, v in pr["params"].items() if isinstance(v, float) and v < big}
        out[name] = st
    return out


def main() -> None:
    cfg = load_config()
    raw_dir = UI_DIR / "rbf"
    if not any(raw_dir.rglob("*.rbf")):
        print("[ui] Dumping RBF UI files from data.rpf...")
        subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"], "--quiet",
                        "extract", "data.rpf", "--kind", "rbf", "-o", str(raw_dir)], check=True)
    xml_dir = UI_DIR / "xml"
    xml_dir.mkdir(parents=True, exist_ok=True)
    index: dict[str, str] = {}
    bad = 0
    for f in sorted(raw_dir.rglob("*.rbf")):
        try:
            x = rbf_to_xml(f.read_bytes())
        except Exception as e:  # a few files use another header
            bad += 1
            print(f"[ui] skip {f.name}: {e}")
            continue
        m = re.search(r"<Id>([^<]+)</Id>", x)
        rel = (m.group(1).strip() if m else f"_unnamed/{f.stem}") + ".xml"
        dest = xml_dir / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(x, encoding="utf-8")
        index[rel] = f.stem
    (UI_DIR / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    print(f"[ui] Wrote {len(index)} UI files to {xml_dir} ({bad} skipped).")
    styles = resolve_styles(APP_STYLES)
    conv = json.loads((ROOT / "work" / "meta" / "pso" / "data" / "1c330000.json").read_text(encoding="utf-8"))
    by_key = {e["Key"]: e["Item"] for e in conv["objects"]["6c14946800000100"]}
    for src in APP_CONVERSIONS:
        item = by_key[joaat(src)]
        hashes = {f"{src}/{k}": v for k, v in item.items() if k in ("eae4e11a", "d54a5b42", "c97b06e0") and v}
        styles.update(resolve_styles(list(hashes), hashes))
    dest = ROOT / "public" / "data" / "ui_styles.json"
    # Map label text styles: minimap config (data.rpf@1c2fb000) table b798585d maps each label
    # category (caa125cf 6c2ae706) to two UI styles, 78807d00 (the bright one) and 250eb718
    # (a dimmed one; when the game uses it is unknown). Their names aren't known, only hashes.
    cats = {4190834021: "state", 2593326049: "county", 1476648188: "region", 2247380414: "city",
            239399568: "town", 2132380718: "island", 878673886: "district", 78689837: "landmark",
            2253699734: "ocean", 1195976881: "waterway"}
    mm = json.loads((ROOT / "work" / "meta" / "pso" / "data" / "1c2fb000.json").read_text(encoding="utf-8"))
    label_hashes = {}
    for it in mm["objects"]["b798585d00000101"]:
        label_hashes[cats[it["Key"]]] = it["Item"]["78807d00"]
        label_hashes[cats[it["Key"]] + "_dim"] = it["Item"]["250eb718"]
    labels = resolve_styles(list(label_hashes), label_hashes)
    (ROOT / "public" / "data" / "map_label_styles.json").write_text(json.dumps(labels, indent=1), encoding="utf-8")
    print(f"[ui] Wrote {len(labels)} map label styles.")

    # Image styles: decode their texture from the UI texture pack (SixNG's `stickers --id` reads
    # any texture of the packs by its 64-bit id) to public/data/ui/<STYLE>.png.
    tex_dir = ROOT / "public" / "data" / "ui"
    tex_dir.mkdir(parents=True, exist_ok=True)
    for name, st in styles.items():
        if "texture" not in st:
            continue
        tmp = UI_DIR / "tex"
        subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"], "--quiet",
                        "stickers", "--id", st["texture"], "-o", str(tmp)], check=True, capture_output=True)
        png = next(tmp.rglob(f"{st['texture']}.png"))
        (tex_dir / f"{name}.png").write_bytes(png.read_bytes())
        st["image"] = f"/data/ui/{name}.png"
    dest.write_text(json.dumps(styles, indent=1), encoding="utf-8")
    print(f"[ui] Wrote {len(styles)} resolved styles to {dest}.")

    # UI strings the app shows, by text key, from the English text table (data.rpf@19be010).
    raw = json.loads((ROOT / "work" / "meta" / "text" / "data" / "19be010.json").read_text(encoding="utf-8"))
    table = {int(k, 16): v for k, v in raw.get("strings", raw.get("entries", raw)).items() if isinstance(v, str)}
    texts = {k: table[joaat(k)] for k in APP_TEXT if joaat(k) in table}
    texts.update({k: table[h] for k, h in APP_TEXT_HASHES.items() if h in table})
    (ROOT / "public" / "data" / "ui_text.json").write_text(json.dumps(texts, indent=1), encoding="utf-8")
    print(f"[ui] Wrote {len(texts)} UI strings.")


if __name__ == "__main__":
    main()
