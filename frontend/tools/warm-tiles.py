#!/usr/bin/env python3
"""
Warm the board tiles so the grid reads against the backdrop.

The makisu mats were a cool blue-grey that sat at almost the same value as the
bright day background — 36 of them filled the middle of the screen and read as
one flat slab. This pushes them toward warm bamboo (amber/straw), darkens them
so the neon rim and the symbols pop off them, and lifts local contrast so the
weave is legible at tile size.

It is a HUE ROTATION plus a tone curve, not a repaint: the art, the weave and
the pink rim survive, they just sit in a warmer, deeper key.

Originals are copied to asset-backups/tiles/ (outside public/, so they are never
served) and are never overwritten — re-running always re-reads the master, so
the warming cannot compound.

Usage:  python3 tools/warm-tiles.py [--warmth 0.55] [--darken 0.82] [--contrast 1.18]
"""
import argparse
import colorsys
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TILES = ROOT / "public/assets/tiles"
BACKUP = ROOT / "asset-backups/tiles"
# the warm target hue (bamboo/straw) in HSV degrees
TARGET_HUE = 34.0 / 360.0


def warm(img: Image.Image, warmth: float, darken: float, contrast: float) -> Image.Image:
    a = np.asarray(img.convert("RGBA"), dtype=np.float32) / 255.0
    rgb, alpha = a[..., :3], a[..., 3:]

    mx = rgb.max(axis=-1)
    mn = rgb.min(axis=-1)
    v = mx
    d = mx - mn
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0.0)

    # hue, computed the standard way
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    h = np.zeros_like(v)
    nz = d > 1e-6
    idx = nz & (mx == r)
    h[idx] = ((g[idx] - b[idx]) / d[idx]) % 6
    idx = nz & (mx == g)
    h[idx] = (b[idx] - r[idx]) / d[idx] + 2
    idx = nz & (mx == b)
    h[idx] = (r[idx] - g[idx]) / d[idx] + 4
    h = h / 6.0

    # Rotate only the BLUE-GREY body toward bamboo. The pink rim (hue ~0.9) and
    # anything already warm is left where it is — that is the game's accent and
    # re-hueing it would flatten the tile into one colour.
    # Interpolating blue→amber walks THROUGH GREEN and stops there at anything
    # less than a full lerp, which is exactly what a first pass at warmth=0.55
    # produced. So the body hue is SET to bamboo and only its internal variation
    # is scaled — `warmth` now controls how much of the original spread survives,
    # never the distance to the target.
    body = (h > 0.45) & (h < 0.75)
    BODY_CENTRE = 0.60
    h = np.where(body, TARGET_HUE + (h - BODY_CENTRE) * (1.0 - warmth), h)
    # a touch more saturation in the body so "warm" reads as wood, not as mud
    s = np.where(body, np.clip(s * 1.25 + 0.05, 0, 1), s)

    i = np.floor(h * 6.0)
    f = h * 6.0 - i
    p = v * (1 - s)
    q = v * (1 - f * s)
    t = v * (1 - (1 - f) * s)
    i = (i % 6).astype(np.int32)
    # np.select needs the condition broadcast over the channel axis, so compare
    # against a channel-shaped index rather than the 2-D one.
    i3 = i[..., None]
    out = np.select(
        [i3 == 0, i3 == 1, i3 == 2, i3 == 3, i3 == 4, i3 == 5],
        [
            np.stack([v, t, p], -1), np.stack([q, v, p], -1), np.stack([p, v, t], -1),
            np.stack([p, q, v], -1), np.stack([t, p, v], -1), np.stack([v, p, q], -1),
        ],
    )
    # tone: darken the whole tile, then push contrast around mid grey
    out = np.clip((out * darken - 0.5) * contrast + 0.5, 0, 1)
    out = np.concatenate([out, alpha], axis=-1)
    return Image.fromarray((out * 255).astype(np.uint8), "RGBA")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--warmth", type=float, default=0.55)
    p.add_argument("--darken", type=float, default=0.82)
    p.add_argument("--contrast", type=float, default=1.18)
    args = p.parse_args()

    BACKUP.mkdir(parents=True, exist_ok=True)
    for src in sorted(TILES.glob("*.webp")):
        bak = BACKUP / src.name
        if not bak.exists():
            shutil.copy2(src, bak)
        warm(Image.open(bak), args.warmth, args.darken, args.contrast).save(
            src, "WEBP", quality=95, method=6
        )
        print(f"{src.name}: {bak.stat().st_size // 1024}kB -> {src.stat().st_size // 1024}kB")
    print(f"\nwarmth={args.warmth} darken={args.darken} contrast={args.contrast}")


if __name__ == "__main__":
    main()
