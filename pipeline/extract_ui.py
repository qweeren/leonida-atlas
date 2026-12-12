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


if __name__ == "__main__":
    main()
