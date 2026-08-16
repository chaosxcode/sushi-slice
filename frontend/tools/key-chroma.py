#!/usr/bin/env python3
"""
Key a flat chroma-green background out of a generated symbol and emit a
transparent, trimmed, square WebP at the game's symbol size.

Why the connected-components step: a plain "is this pixel green?" test also
punches holes anywhere green appears INSIDE the artwork (an eye highlight, a
tongue). Only regions that TOUCH THE BORDER are background, so the fill is
found by flood rather than by colour alone.

Despill afterwards: even outside the mask, the green screen bleeds a rim onto
the outline. Clamping G to just above max(R,B) removes it without touching
colours that are legitimately green.

Usage: python3 tools/key-chroma.py <in.png> <out.webp> [--size 512] [--pad 0.04]
"""
import argparse

import cv2
import numpy as np
from PIL import Image


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--size", type=int, default=512)
    ap.add_argument("--pad", type=float, default=0.04, help="breathing room as a fraction")
    a = ap.parse_args()

    rgb = np.asarray(Image.open(a.src).convert("RGB"), dtype=np.int16)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]

    # generous "greenish" test — the key is refined by the flood below
    greenish = ((g - np.maximum(r, b)) > 24).astype(np.uint8)
    n, labels = cv2.connectedComponents(greenish, connectivity=4)
    border = set(labels[0, :]) | set(labels[-1, :]) | set(labels[:, 0]) | set(labels[:, -1])
    border.discard(0)
    bg = np.isin(labels, list(border))

    # soft alpha at the boundary: how far into "green" a pixel sits
    d = (g - np.maximum(r, b)).astype(np.float32)
    soft = np.clip((d - 10) / 26.0, 0, 1)
    alpha = np.where(bg, 1.0 - soft, 1.0)
    alpha = np.clip(alpha, 0, 1)
    alpha[bg & (soft >= 1.0)] = 0.0

    # despill the green rim that survives outside the mask
    out = rgb.astype(np.float32)
    out[..., 1] = np.minimum(out[..., 1], np.maximum(out[..., 0], out[..., 2]) + 12)

    rgba = np.dstack([np.clip(out, 0, 255), alpha * 255]).astype(np.uint8)
    img = Image.fromarray(rgba, "RGBA")

    # trim to the art, then re-centre on a square with a little padding
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    side = int(max(img.size) * (1 + a.pad * 2))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(img, ((side - img.width) // 2, (side - img.height) // 2))
    canvas = canvas.resize((a.size, a.size), Image.LANCZOS)
    canvas.save(a.dst, "WEBP", quality=95, method=6)

    op = (np.asarray(canvas)[..., 3] > 8).mean()
    print(f"{a.dst}: {a.size}x{a.size}, {op * 100:.1f}% opaque")


if __name__ == "__main__":
    main()
