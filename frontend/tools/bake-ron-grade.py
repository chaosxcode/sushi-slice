#!/usr/bin/env python3
"""
Bake the mascot's colour grade into her atlas pages.

This replaces a per-frame Pixi ColorMatrixFilter with a one-off pixel pass, so
the look survives with ZERO runtime cost. It reproduces Pixi's own maths exactly
so the baked art matches what the filter was drawing:

    ColorMatrixFilter.saturate(a, multiply=true)
        x = a * 2/3 + 1 ;  y = (x - 1) * -0.5
        [x y y]
        [y x y]   applied to straight (un-premultiplied) RGB
        [y y x]
    ColorMatrixFilter.brightness(b, multiply=true)
        a uniform scale, which commutes with the matrix above — so the order the
        two were applied in does not matter, and this is just `b * sat(rgb)`.

Pixi's shader divides colour by alpha before the matrix and re-multiplies after,
i.e. it grades STRAIGHT rgb — which is what PIL hands us, so no premultiply
dance is needed here.

Alpha is copied through untouched: grading it would eat her soft edges.

Originals are copied to asset-backups/ron/ (outside public/, so they are never
served or bundled) and are never overwritten — re-running at a different
strength always re-reads the ungraded source, so the grade cannot compound.

Usage:  python3 tools/bake-ron-grade.py [--saturate 0.22] [--brightness 1.07]
"""
import argparse
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RON = ROOT / "public/assets/ron"
BACKUP = ROOT / "asset-backups/ron"


def graded(img: Image.Image, sat: float, bright: float) -> Image.Image:
    a = np.asarray(img.convert("RGBA"), dtype=np.float32)
    rgb, alpha = a[..., :3], a[..., 3:]
    x = sat * 2.0 / 3.0 + 1.0
    y = (x - 1.0) * -0.5
    m = np.array([[x, y, y], [y, x, y], [y, y, x]], dtype=np.float32)
    out = rgb @ m.T * bright
    out = np.clip(out, 0, 255)
    return Image.fromarray(np.concatenate([out, alpha], axis=-1).astype(np.uint8), "RGBA")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--saturate", type=float, default=0.22)
    p.add_argument("--brightness", type=float, default=1.07)
    p.add_argument("--quality", type=int, default=92)
    args = p.parse_args()

    pages = [s["image"] for s in json.loads((RON / "ron_anim.json").read_text())["sheets"]]
    BACKUP.mkdir(parents=True, exist_ok=True)

    for name in pages:
        src, bak = RON / name, BACKUP / name
        if not bak.exists():
            shutil.copy2(src, bak)          # first run only — the ungraded master
        img = Image.open(bak)               # ALWAYS grade from the master
        graded(img, args.saturate, args.brightness).save(
            src, "WEBP", quality=args.quality, method=6
        )
        print(f"{name}: {bak.stat().st_size // 1024}kB -> {src.stat().st_size // 1024}kB")

    print(f"\nbaked saturate={args.saturate} brightness={args.brightness}")


if __name__ == "__main__":
    main()
