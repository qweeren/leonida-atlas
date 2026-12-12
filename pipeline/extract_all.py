"""Run the complete Leonida Atlas extraction pipeline from a local GTA VI install."""
from __future__ import annotations
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run_step(script: str) -> None:
    print(f"\n================ {script} ================")
    subprocess.run([sys.executable, str(ROOT / "pipeline" / script)], check=True)


def main() -> None:
    run_step("extract_palettes.py")
    run_step("extract_labels.py")
    run_step("pack_tiles.py")
    run_step("extract_roads.py")
    run_step("extract_regions.py")
    run_step("extract_blips.py")
    run_step("extract_interiors.py")
    print("\n[extract_all] Complete! Start the app with `npm run dev`.")


if __name__ == "__main__":
    main()
