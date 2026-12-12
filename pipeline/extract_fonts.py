"""Convert the game's UI fonts to TrueType for the browser.

The fonts live in the Scaleform font library gfxfontlib_efigs (data.rpf, a GFX/SWF movie) as
DefineFont3 tags: quadratic outlines on a 20480-unit em, plus advances and kerning. TrueType
outlines are quadratic too, so each glyph converts exactly (scaled to a 2048 em, y flipped).
The UI refers to fonts as $fontN; the map from $fontN to font name is in
work/meta/toc_files/data/01b356000.pso and is written next to the fonts as fontmap.json.

Output: public/fonts/<name>.ttf (+ fontmap.json). Game assets: never committed.
"""
from __future__ import annotations

import json
import re
import struct
import subprocess
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "fonts"
SCALE = 0.1  # 20480 em -> 2048 em


def load_config() -> dict:
    return json.loads((ROOT / "config.local.json").read_text(encoding="utf-8"))


def joaat(s: str) -> int:
    h = 0
    for c in s.lower().encode():
        h = (h + c) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    return (h + (h << 15)) & 0xFFFFFFFF


# --- SWF ----------------------------------------------------------------------------------------
def swf_tags(b: bytes):
    if b[:3] in (b"CFX", b"CWS"):
        b = b[:8] + zlib.decompress(b[8:])
    p = 8
    nbits = b[p] >> 3
    p += (5 + 4 * nbits + 7) // 8 + 4
    while p < len(b):
        h = struct.unpack_from("<H", b, p)[0]
        p += 2
        code, ln = h >> 6, h & 0x3F
        if ln == 0x3F:
            ln = struct.unpack_from("<I", b, p)[0]
            p += 4
        yield code, b[p:p + ln]
        p += ln
        if code == 0:
            break


class Bits:
    def __init__(self, d: bytes, p: int):
        self.d, self.bit = d, p * 8

    def u(self, n: int) -> int:
        v = 0
        for _ in range(n):
            v = (v << 1) | ((self.d[self.bit >> 3] >> (7 - (self.bit & 7))) & 1)
            self.bit += 1
        return v

    def s(self, n: int) -> int:
        v = self.u(n)
        return v - (1 << n) if n and v & (1 << (n - 1)) else v


def glyph_contours(shape: bytes) -> list[list[tuple[int, int, bool]]]:
    """SWF glyph SHAPE -> contours of (x, y, on_curve) in SWF units (y down)."""
    r = Bits(shape, 0)
    fill_bits, line_bits = r.u(4), r.u(4)
    x = y = 0
    contours: list[list[tuple[int, int, bool]]] = []
    cur: list[tuple[int, int, bool]] = []
    while True:
        if r.u(1) == 0:
            flags = r.u(5)
            if flags == 0:
                break
            if flags & 1:  # move to
                n = r.u(5)
                x, y = r.s(n), r.s(n)
                if cur:
                    contours.append(cur)
                cur = [(x, y, True)]
            if flags & 2:
                r.u(fill_bits)
            if flags & 4:
                r.u(fill_bits)
            if flags & 8:
                r.u(line_bits)
            if flags & 16:
                raise ValueError("new styles in a glyph")
        elif r.u(1):  # straight
            n = r.u(4) + 2
            if r.u(1):
                x, y = x + r.s(n), y + r.s(n)
            elif r.u(1):
                y += r.s(n)
            else:
                x += r.s(n)
            cur.append((x, y, True))
        else:  # curve
            n = r.u(4) + 2
            cx, cy = x + r.s(n), y + r.s(n)
            x, y = cx + r.s(n), cy + r.s(n)
            cur += [(cx, cy, False), (x, y, True)]
    if cur:
        contours.append(cur)
    out = []
    for c in contours:
        if len(c) > 1 and c[0][:2] == c[-1][:2]:
            c = c[:-1]
        if len(c) >= 2:
            out.append(c)
    return out


def parse_font3(d: bytes) -> dict:
    _, flags, _, nl = struct.unpack_from("<HBBB", d, 0)
    name = d[5:5 + nl].rstrip(b"\0").decode()
    q = 5 + nl
    ng = struct.unpack_from("<H", d, q)[0]
    q += 2
    wide_off, wide_codes = flags & 0x08, flags & 0x04
    osz = 4 if wide_off else 2
    offs = [struct.unpack_from("<I" if wide_off else "<H", d, q + i * osz)[0] for i in range(ng + 1)]
    shapes = [d[q + offs[i]:q + (offs[i + 1] if i + 1 < ng else offs[ng])] for i in range(ng)]
    p = q + offs[ng]
    cfmt = "<H" if wide_codes else "<B"
    csz = 2 if wide_codes else 1
    codes = [struct.unpack_from(cfmt, d, p + i * csz)[0] for i in range(ng)]
    p += ng * csz
    font = {"name": name, "bold": bool(flags & 1), "italic": bool(flags & 2), "codes": codes,
            "glyphs": [glyph_contours(s) for s in shapes], "ascent": 0, "descent": 0, "leading": 0,
            "advances": [0] * ng, "kerning": []}
    if flags & 0x80:  # layout
        font["ascent"], font["descent"], font["leading"] = struct.unpack_from("<hhh", d, p)
        p += 6
        font["advances"] = list(struct.unpack_from(f"<{ng}h", d, p))
        p += 2 * ng
        r = Bits(d, p)
        for _ in range(ng):  # bounds RECTs
            n = r.u(5)
            r.u(4 * n)
            r.bit = (r.bit + 7) // 8 * 8
        p = r.bit // 8
        nk = struct.unpack_from("<H", d, p)[0]
        p += 2
        for _ in range(nk):
            a, b2 = struct.unpack_from("<HH" if wide_codes else "<BB", d, p)
            p += 2 * csz
            adj = struct.unpack_from("<h", d, p)[0]
            p += 2
            font["kerning"].append((a, b2, adj))
    return font


# --- TrueType writer ------------------------------------------------------------------------------
def _checksum(b: bytes) -> int:
    b += b"\0" * (-len(b) % 4)
    return sum(struct.unpack(f">{len(b) // 4}I", b)) & 0xFFFFFFFF


def _name_table(family: str, sub: str) -> bytes:
    recs = [(1, family), (2, sub), (4, f"{family} {sub}".strip()), (6, re.sub(r"[^A-Za-z0-9-]", "", family + "-" + sub))]
    data = b""
    rows = b""
    for nid, s in recs:
        e = s.encode("utf-16-be")
        rows += struct.pack(">HHHHHH", 3, 1, 0x409, nid, len(e), len(data))
        data += e
    return struct.pack(">HHH", 0, len(recs), 6 + 12 * len(recs)) + rows + data


def _cmap(mapping: dict[int, int]) -> bytes:
    codes = sorted(c for c in mapping if c < 0xFFFF)
    segs = []
    for c in codes:
        if segs and c == segs[-1][1] + 1 and mapping[c] - c == mapping[segs[-1][0]] - segs[-1][0]:
            segs[-1][1] = c
        else:
            segs.append([c, c])
    segs.append([0xFFFF, 0xFFFF])
    n = len(segs)
    ends = b"".join(struct.pack(">H", e) for _, e in segs)
    starts = b"".join(struct.pack(">H", s) for s, _ in segs)
    deltas = b"".join(struct.pack(">h", ((mapping[s] - s) + 0x8000) % 0x10000 - 0x8000 if s != 0xFFFF else 1) for s, _ in segs)
    ranges = b"\0\0" * n
    sr = 2 * (1 << (n.bit_length() - 1))
    body = struct.pack(">HHHH", n * 2, sr, (n.bit_length() - 1), n * 2 - sr) + ends + b"\0\0" + starts + deltas + ranges
    sub = struct.pack(">HHH", 4, 6 + len(body), 0) + body
    return struct.pack(">HHHHI", 0, 1, 3, 1, 12) + sub


def build_ttf(f: dict) -> bytes:
    em = 2048
    # glyph 0 = .notdef (empty), game glyph i -> i + 1
    glyphs = [[]] + [[[(round(x * SCALE), round(-y * SCALE), on) for x, y, on in c] for c in g] for g in f["glyphs"]]
    adv = [em // 2] + [max(0, round(a * SCALE)) for a in f["advances"]]
    glyf = b""
    loca = []
    bbox_all = [0, 0, 0, 0]
    lsbs = []
    max_pts = max_cnt = 0
    for gi, contours in enumerate(glyphs):
        loca.append(len(glyf))
        if not contours:
            lsbs.append(0)
            continue
        xs = [p[0] for c in contours for p in c]
        ys = [p[1] for c in contours for p in c]
        bb = (min(xs), min(ys), max(xs), max(ys))
        bbox_all = [min(bbox_all[0], bb[0]), min(bbox_all[1], bb[1]), max(bbox_all[2], bb[2]), max(bbox_all[3], bb[3])]
        lsbs.append(bb[0])
        ends, flags, dx, dy = [], b"", b"", b""
        px = py = n = 0
        for c in contours:
            for x, y, on in c:
                flags += bytes([1 if on else 0])
                dx += struct.pack(">h", x - px)
                dy += struct.pack(">h", y - py)
                px, py = x, y
                n += 1
            ends.append(n - 1)
        max_pts, max_cnt = max(max_pts, n), max(max_cnt, len(contours))
        g = struct.pack(">hhhhh", len(contours), *bb) + b"".join(struct.pack(">H", e) for e in ends)
        g += struct.pack(">H", 0) + flags + dx + dy
        glyf += g + b"\0" * (-len(g) % 4)
    loca.append(len(glyf))
    ng = len(glyphs)
    asc = round(f["ascent"] * SCALE)
    desc = round(f["descent"] * SCALE)
    gap = round(f["leading"] * SCALE)
    mapping = {c: i + 1 for i, c in enumerate(f["codes"])}
    sub = ("Bold " if f["bold"] else "") + ("Italic" if f["italic"] else "") or "Regular"
    tables = {
        "head": struct.pack(">IIIIHHQQhhhhHHhhh", 0x00010000, 0x00010000, 0, 0x5F0F3CF5, 0x000B, em, 0, 0,
                            *bbox_all, (1 if f["bold"] else 0) | (2 if f["italic"] else 0), 8, 2, 1, 0),
        "hhea": struct.pack(">IhhhHhhhhhhhhhhhH", 0x00010000, asc, -desc, gap, max(adv), min(lsbs), 0,
                            bbox_all[2], 1, 0, 0, 0, 0, 0, 0, 0, ng),
        "maxp": struct.pack(">IHHHHHHHHHHHHHH", 0x00010000, ng, max_pts, max_cnt, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0),
        "OS/2": struct.pack(">HhHHHhhhhhhhhhhh10sIIII4sHHHhhhHHIIhhHHH", 4, sum(adv) // ng, 700 if f["bold"] else 400, 5, 0,
                            em // 5, em // 5, 0, em // 10, em // 5, em // 5, 0, em // 3, em // 20, em // 4, 0, b"\0" * 10,
                            1, 0, 0, 0, b"RSGM", (0x20 if f["bold"] else 0) | (1 if f["italic"] else 0) or 0x40,
                            min(mapping), min(max(mapping), 0xFFFF), asc, -desc, gap, max(asc, bbox_all[3]), max(desc, -bbox_all[1]),
                            1, 0, round(em * 0.5), round(em * 0.7), 0, 32, 2),
        "hmtx": b"".join(struct.pack(">Hh", a, l) for a, l in zip(adv, lsbs)),
        "cmap": _cmap(mapping),
        "loca": b"".join(struct.pack(">I", o) for o in loca),
        "glyf": glyf,
        "name": _name_table(f["name"], sub),
        "post": struct.pack(">IIhhIIIII", 0x00030000, 0, -em // 10, em // 20, 0, 0, 0, 0, 0),
    }
    pairs = sorted({(mapping[a], mapping[b], round(v * SCALE)) for a, b, v in f["kerning"] if a in mapping and b in mapping and v})
    if pairs:
        n = len(pairs)
        sr = 6 * (1 << (n.bit_length() - 1))
        body = struct.pack(">HHHH", n, sr, n.bit_length() - 1, n * 6 - sr) + b"".join(struct.pack(">HHh", *p) for p in pairs)
        tables["kern"] = struct.pack(">HH", 0, 1) + struct.pack(">HHH", 0, 6 + len(body), 0x0001) + body
    tags = sorted(tables)
    nt = len(tags)
    sr = 16 * (1 << (nt.bit_length() - 1))
    head = struct.pack(">IHHHH", 0x00010000, nt, sr, nt.bit_length() - 1, nt * 16 - sr)
    off = 12 + 16 * nt
    dirs = b""
    blob = b""
    for t in tags:
        data = tables[t]
        dirs += struct.pack(">4sIII", t.encode(), _checksum(data), off + len(blob), len(data))
        blob += data + b"\0" * (-len(data) % 4)
    font = head + dirs + blob
    adj = (0xB1B0AFBA - _checksum(font)) & 0xFFFFFFFF
    i = 12 + 16 * tags.index("head")
    hoff = struct.unpack_from(">I", font, i + 8)[0]
    return font[:hoff + 8] + struct.pack(">I", adj) + font[hoff + 12:]


def main() -> None:
    cfg = load_config()
    gfx_dir = ROOT / "work" / "ui" / "gfx"
    if not any(gfx_dir.rglob("*.gfx")):
        subprocess.run([cfg["sixngExe"], "--game", cfg["gameDir"], "--work", cfg["sixngWorkDir"], "--quiet",
                        "extract", "data.rpf", "--kind", "gfx", "--raw", "-o", str(gfx_dir)], check=True)
    lib = next(p for p in gfx_dir.rglob("*.gfx") if b"fontlib_gfxfontlib_efigs_Main" in p.read_bytes()[:4096])
    OUT.mkdir(parents=True, exist_ok=True)
    fonts = [parse_font3(d) for code, d in swf_tags(lib.read_bytes()) if code == 75]
    names = {joaat(f["name"]): f["name"] for f in fonts}
    for f in fonts:
        (OUT / f"{f['name']}.ttf").write_bytes(build_ttf(f))
    # Font map: entries in 01b356000.pso are runs of [font name hash, $fontN hash, bold-variant hash?].
    raw = (ROOT / "work" / "meta" / "toc_files" / "data" / "01b356000.pso").read_bytes()
    ids = {joaat(f"$font{n}"): f"$font{n}" for n in range(256)}
    fmap: dict[str, dict] = {}
    for o in range(0, len(raw) - 8, 4):
        a, b = struct.unpack_from("<II", raw, o)
        if a in names and b in ids and ids[b] not in fmap:
            c = struct.unpack_from("<I", raw, o + 8)[0]
            fmap[ids[b]] = {"regular": names[a], "bold": names.get(c, "")}
    (OUT / "fontmap.json").write_text(json.dumps(fmap, indent=1), encoding="utf-8")
    # One @font-face per font, family = the game's font name. --lh-<name> is the font's line
    # height in em (ascent + descent, as Scaleform lays out lines before adding leading).
    css = []
    for f in fonts:
        css.append(f"@font-face {{ font-family: '{f['name']}'; src: url('/fonts/{f['name']}.ttf') format('truetype'); }}")
    css.append(":root {")
    for f in fonts:
        css.append(f"  --lh-{f['name']}: {round((f['ascent'] + f['descent']) / 20480, 5)};")
    css.append("}")
    (OUT / "fonts.css").write_text("\n".join(css) + "\n", encoding="utf-8")
    print(f"[fonts] Wrote {len(fonts)} fonts and {len(fmap)} $font ids to {OUT}.")


if __name__ == "__main__":
    main()
