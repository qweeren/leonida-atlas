"""Print a compact outline of a decoded fwui prefab (work/ui/xml/<id>.xml):
node type, name, style, non-default layout values and bound data paths."""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_LAYOUT = {"widthContentMode", "heightContentMode", "horizontalAlignment", "verticalAlignment"}


def text(e, tag):
    x = e.find(tag)
    return x.text.strip() if x is not None and x.text else ""


def outline(node, depth=0):
    typ = node.get("type", node.tag)
    name = text(node, "Name")
    style = text(node, "Style")
    lp = node.find("LayoutParams")
    lay = []
    if lp is not None:
        for c in lp:
            if c.tag in SKIP_LAYOUT:
                v = (c.text or "").strip()
                if v not in ("CONTENT_MODE_AUTO", "HALIGN_STRETCH", "VALIGN_STRETCH"):
                    lay.append(v.replace("CONTENT_MODE_", "").replace("ALIGN_", "").lower())
            else:
                lay.append(f"{c.tag}={c.get('value', (c.text or '').strip())}")
    dl = node.find("DependencyLayoutParams")
    if dl is not None:
        lay += [f"{c.tag}={c.get('value', (c.text or '').strip())}" for c in dl if c.tag != "ChildSpanFlags"]
    binds = []
    for li in node.findall("./BindingSet/LinkRequests/Item"):
        tgt = text(li.find("MemberPath") or li, "Path")
        src = li.find("BindingSetup")
        conv = li.find("Converter")
        binds.append(f"{tgt}<-{text(src, 'Path') if src is not None else '?'}"
                     + (f"[{conv.get('type','').replace('rage__fwui','')}:{text(conv,'SourceID') or text(conv,'Operator')}]" if conv is not None else ""))
    extra = []
    for tag in ("Visible", "TextId", "LocalizedText", "Text", "TextureId", "Prefab", "PrefabId"):
        x = node.find(tag)
        if x is not None:
            extra.append(f"{tag}={x.get('value', (x.text or '').strip())}")
    print("  " * depth + f"{typ} {name}" + (f" style={style}" if style else "")
          + (f" [{', '.join(lay)}]" if lay else "") + (f" {' '.join(extra)}" if extra else "")
          + (f" binds: {'; '.join(binds)}" if binds else ""))
    for ch in node.findall("./Children/Item"):
        outline(ch, depth + 1)


if __name__ == "__main__":
    p = Path(sys.argv[1])
    if not p.exists():
        p = ROOT / "work" / "ui" / "xml" / (sys.argv[1] + ".xml")
    root = ET.parse(p).getroot()
    obj = root.find("PrefabObject")
    outline(obj if obj is not None else root)
