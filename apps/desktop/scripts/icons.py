"""Draws the WickXC icon (the white logo on a black tile) at every size the PWA and the Tauri
bundle use. The logo is "Alpha", one line that draws a C and crosses itself into an X. Small icons
take the path of ``BrandMark`` in ``apps/web/src/shell/icons.tsx``, whose gap at the crossing is
wider so that it stays open at 16 pixels; larger ones take ``LARGE``.

Run it with any Python that has Pillow: ``python3 apps/desktop/scripts/icons.py``. The outputs are
committed; no build step runs this. An installed app takes a new icon only when the icon's address
changes, so give the web files other names when the picture changes (``WEB_FILES``, ``index.html``,
``vite.config.ts``, ``usePriceAlerts.ts``)."""

import re
from math import acos, cos, hypot, sin
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
WEB = ROOT / "apps/web/public/icons"
TAURI = ROOT / "apps/desktop/src-tauri/icons"
TILE = (0, 0, 0, 255)
SYMBOL = (255, 255, 255, 255)
SMALL = 48  # up to this size an icon takes the path with the wider gap

LARGE = (  # in a 256 x 256 box
    "M251.81 30.5 L159.87 189.75 A77.5 77.5 0 0 1 92.75 228.5 A88.56 100.5 0 0 1 4.19 128 "
    "A88.56 100.5 0 0 1 92.75 27.5 A77.5 77.5 0 0 1 159.87 66.25 L164.34 74 L139.51 117 "
    "L122.63 87.75 A34.5 34.5 0 0 0 92.75 70.5 A45.56 57.5 0 0 0 47.19 128 A45.56 57.5 0 0 0 "
    "92.75 185.5 A34.5 34.5 0 0 0 122.63 168.25 L202.16 30.5 Z M201.87 139 L251.81 225.5 "
    "L202.16 225.5 L177.04 182 Z"
)

WEB_FILES = [  # name, size, square to the edges, the logo's share of the width
    ("alpha-32.png", 32, False, 0.76),
    ("alpha-192.png", 192, False, 0.66),
    ("alpha-512.png", 512, False, 0.66),
    ("alpha-maskable-512.png", 512, True, 0.56),  # inside the circle that a launcher may cut out
    ("alpha-apple-touch.png", 180, True, 0.62),  # iOS rounds the corners itself
]
TAURI_FILES = [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)]
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

Point = tuple[float, float]


def arc(start: Point, end: Point, rx: float, ry: float, clockwise: bool) -> list[Point]:
    """Points on the short arc of an upright ellipse: ``A rx ry 0 0 sweep x y`` of an SVG path."""
    x, y = (start[0] - end[0]) / 2 / rx, (start[1] - end[1]) / 2 / ry
    half = hypot(x, y)  # half the chord, on the unit circle
    away = max(0.0, 1 - half * half) ** 0.5 / half * (1 if clockwise else -1)
    cx, cy = y * away, -x * away  # the centre, seen from the middle of the chord
    ux, uy, vx, vy = x - cx, y - cy, -x - cx, -y - cy
    turn = acos(max(-1.0, min(1.0, ux * vx + uy * vy))) * (1 if clockwise else -1)
    mx, my = (start[0] + end[0]) / 2 + cx * rx, (start[1] + end[1]) / 2 + cy * ry
    steps = 64
    turns = [turn * i / steps for i in range(1, steps + 1)]
    return [
        (mx + rx * (ux * cos(a) - uy * sin(a)), my + ry * (ux * sin(a) + uy * cos(a)))
        for a in turns
    ]


def outlines(path: str) -> list[list[Point]]:
    """The closed outlines of an SVG path that is made of ``M``, ``L``, ``A`` and ``Z`` alone."""
    result: list[list[Point]] = []
    for command, text in re.findall(r"([A-Za-z])([^A-Za-z]*)", path):
        v = [float(n) for n in text.split()]
        if command == "M":
            result.append([(v[0], v[1])])
        elif command == "L":
            result[-1].append((v[0], v[1]))
        elif command == "A":
            result[-1] += arc(result[-1][-1], (v[5], v[6]), v[0], v[1], v[4] == 1)
        elif command != "Z":
            raise ValueError(f"the logo's path holds {command!r}, which this script cannot draw")
    return result


def small_path() -> str:
    source = (ROOT / "apps/web/src/shell/icons.tsx").read_text(encoding="utf-8")
    found = re.search(r"function BrandMark.*?<path d=\"([^\"]+)\"", source, re.DOTALL)
    if found is None:
        raise ValueError("no path of BrandMark in icons.tsx")
    return found[1]


def draw(size: int, *, square: bool = False, share: float | None = None) -> Image.Image:
    if share is None:
        share = 0.76 if size <= SMALL else 0.66  # small icons need a larger logo to stay readable
    s = size * (8 if size <= 512 else 4)  # draw large, then downsample for smooth edges
    image = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(image)
    if square:
        d.rectangle((0, 0, s, s), fill=TILE)
    else:
        d.rounded_rectangle((0, 0, s - 1, s - 1), radius=s * 0.22, fill=TILE)
    shapes = outlines(small_path() if size <= SMALL else LARGE)
    xs, ys = zip(*(point for shape in shapes for point in shape), strict=True)
    unit = s * share / (max(xs) - min(xs))
    mx, my = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    for shape in shapes:
        at = [(s / 2 + (x - mx) * unit, s / 2 + (y - my) * unit) for x, y in shape]
        d.polygon(at, fill=SYMBOL)
    return image.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    WEB.mkdir(parents=True, exist_ok=True)
    TAURI.mkdir(parents=True, exist_ok=True)
    for name, size, square, share in WEB_FILES:
        draw(size, square=square, share=share).save(WEB / name, optimize=True)
    for name, size in TAURI_FILES:
        draw(size).save(TAURI / name, optimize=True)
    ico = [draw(size) for size in ICO_SIZES]
    ico[-1].save(TAURI / "icon.ico", sizes=[(n, n) for n in ICO_SIZES], append_images=ico[:-1])
    draw(1024).save(TAURI / "icon.icns")


if __name__ == "__main__":
    main()
