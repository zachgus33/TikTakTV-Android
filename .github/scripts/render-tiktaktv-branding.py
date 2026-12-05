#!/usr/bin/env python3
"""Render the native brand resources from the checked-in SVG originals.

Requires librsvg's rsvg-convert. Existing resource names and pixel dimensions
stay stable so theme choices, launcher aliases and TV layouts keep working.
The wordmark outlines use the Inter font already bundled with the app.
"""
from pathlib import Path
import re
import struct
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
PALETTE = {
    "gold": "#e5bd63",
    "jade": "#77d9b0",
    "emerald": "#77d9b0",
    "rose_gold": "#e8b4b8",
    "arctic_blue": "#93d1f6",
    "copper": "#d8946b",
    "graphite": "#bdc6cf",
}


def render(path: Path, source: str, color: str) -> None:
    width, height = struct.unpack(">II", path.read_bytes()[16:24])
    svg = (ROOT / "branding" / f"tiktaktv-{source}.svg").read_text()
    svg = svg.replace("#93d1f6", color)
    _, _, source_width, source_height = map(float, ET.fromstring(svg).get("viewBox").split())
    scale = min(width / source_width, height / source_height)
    rendered_width, rendered_height = source_width * scale, source_height * scale
    subprocess.run([
        "rsvg-convert", "--width", str(rendered_width), "--height", str(rendered_height),
        "--page-width", str(width), "--page-height", str(height),
        "--left", str(max(0, (width - rendered_width) / 2)),
        "--top", str(max(0, (height - rendered_height) / 2)), "--output", str(path),
    ], input=svg.encode(), check=True)


def main() -> None:
    count = 0
    for path in sorted((ROOT / "app/src/main/res").glob("*/*.png")):
        name = path.stem
        if name.startswith(("app_logo_wordmark", "livetv_wordmark_iptv")) or name == "nuvio_text":
            source = "wordmark"
        elif name.startswith("ic_launcher") or name == "app_logo_mark":
            source = "icon"
        elif name.startswith("banner") or name == "tv_banner":
            source = "banner"
        else:
            continue
        suffix = re.sub(r"^(app_logo_wordmark|livetv_wordmark_iptv|ic_launcher|banner)_?", "", name)
        render(path, source, PALETTE.get(suffix, "#93d1f6"))
        count += 1
    print(f"Rendered {count} native brand resources.")


if __name__ == "__main__":
    main()
