#!/usr/bin/env python3
"""
Recolour the mascot's ACCENT colour, keeping her on-model.

Shifts only her hot pink (hair bow, cleaver splatter, apron X, boot soles,
bandage flecks). Her skin, the white apron, the black top and the CYAN HAIR
STREAK all sit below the saturation threshold, so they survive untouched — which
is the whole reason she still reads as the same character rather than a
palette-swapped stranger. Widening SAT_MIN is the fastest way to ruin that.

It works on her real art, so it costs no Higgsfield credits and cannot drift
off-model the way a regeneration would.

    python3 tools/recolor-ron.py --variant gold                 # the still only
    python3 tools/recolor-ron.py --variant gold --all-sheets    # all 7 clips

--all-sheets writes the graded sheets in public/assets/ron/ IN PLACE, so it
copies them to asset-backups/ron-pre-recolour/ first. Note that
tools/bake-ron-grade.py always re-grades from the ungraded masters and would
therefore WIPE a recolour on its next run — recolour after grading, not before.

Parked, not shipped: see docs/parked-mascot-recolours/README.md.
"""
import argparse
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LIVE = ROOT / "public/assets/ron"
STILL = ROOT / "public/assets/kaiten/ron_still.webp"

# target hue in degrees for the accent
VARIANTS = {"gold": 44, "jade": 152, "violet": 272, "ice": 192, "crimson": 355}
SAT_MIN = 0.30  # below this is skin / whites / greys — do not touch


def to_hsv(rgb: np.ndarray):
    mx = rgb.max(2)
    mn = rgb.min(2)
    d = mx - mn
    s = np.where(mx > 0, d / np.maximum(mx, 1e-6), 0)
    h = np.zeros_like(mx)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    m = d > 1e-6
    i = m & (mx == r); h[i] = ((g - b)[i] / d[i]) % 6
    i = m & (mx == g); h[i] = ((b - r)[i] / d[i]) + 2
    i = m & (mx == b); h[i] = ((r - g)[i] / d[i]) + 4
    return (h * 60) % 360, s, mx


def to_rgb(h, s, v):
    c = v * s
    x = c * (1 - np.abs(((h / 60) % 2) - 1))
    z = np.zeros_like(h)
    out = np.stack([z, z, z], -1)
    bands = [(0, 60, (c, x, z)), (60, 120, (x, c, z)), (120, 180, (z, c, x)),
             (180, 240, (z, x, c)), (240, 300, (x, z, c)), (300, 360, (c, z, x))]
    for lo, hi, arr in bands:
        k = (h >= lo) & (h < hi)
        for i in range(3):
            out[..., i] = np.where(k, arr[i], out[..., i])
    return np.clip(out + (v - c)[..., None], 0, 1)


def recolour(path: Path, target: int, lift: bool) -> Image.Image:
    a = np.asarray(Image.open(path).convert("RGBA")).astype(np.float32)
    rgb, alpha = a[..., :3] / 255.0, a[..., 3:]
    h, s, v = to_hsv(rgb)
    # her pink straddles 0deg, so the mask has to wrap around the hue circle
    pink = (s > SAT_MIN) & (((h >= 295) & (h <= 360)) | (h <= 12))
    h2 = np.where(pink, target, h)
    # gold alone goes muddy at her original value; the rest keep her value structure
    v2 = np.where(pink, np.clip(v * 1.10, 0, 1), v) if lift else v
    out = to_rgb(h2, s, v2) * 255
    return Image.fromarray(np.concatenate([out, alpha], -1).astype(np.uint8), "RGBA")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--variant", required=True, choices=sorted(VARIANTS))
    ap.add_argument("--all-sheets", action="store_true")
    args = ap.parse_args()
    target = VARIANTS[args.variant]
    lift = args.variant == "gold"

    if not args.all_sheets:
        out = ROOT / f"docs/parked-mascot-recolours/ron_{args.variant}.webp"
        recolour(STILL, target, lift).save(out, "WEBP", quality=94, method=6)
        print(f"wrote {out.relative_to(ROOT)}")
        return

    backup = ROOT / "asset-backups/ron-pre-recolour"
    if not backup.exists():
        backup.mkdir(parents=True)
        for f in LIVE.glob("*.webp"):
            shutil.copy2(f, backup / f.name)
        print(f"backed up -> {backup.relative_to(ROOT)}")

    atlas = json.loads((LIVE / "ron_anim.json").read_text())
    for sheet in atlas["sheets"]:
        p = LIVE / sheet["image"]
        recolour(p, target, lift).save(p, "WEBP", quality=90, method=6)
        print(f"  recoloured {sheet['image']}")


if __name__ == "__main__":
    main()
