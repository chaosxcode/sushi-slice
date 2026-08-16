#!/usr/bin/env python3
"""
SHARPEN THE MASCOT — crop the dead padding out of every sprite sheet, then
upscale what is left, and rewrite the atlas to match.

WHY. Her idle body is only 522px tall in the source art, but the game draws her
at `rh = min(innerHeight*0.72, 720) * 0.9` — up to 648 CSS px — onto a canvas
whose `resolution` is `min(max(devicePixelRatio,1),3)` but never below 2. So on
every desktop she is upscaled ~2.5x by the GPU, and on a 3x phone ~3x. That
browser-side bilinear stretch is the blur; nothing about the grade or the
compression causes it.

WHAT. Two separate wins, in this order:

  1. CROP. Every sheet is a canvas far bigger than the frames packed into it —
     ron_anim_idle.webp is 4060x3732 but the atlas only addresses 2400x3132, and
     the pixels beyond that are fully transparent. Cropping to the atlas extent
     is free: it changes no frame coordinate (the origin stays at 0,0), it just
     stops shipping and uploading ~48% dead pixels. On its own this HALVES the
     mascot's VRAM.

  2. UPSCALE by SCALE. Costs 4x the pixels of the cropped sheet, so cropping
     first is what makes 2x affordable — net VRAM lands near 2x the original
     rather than 4x.

Interpolation cannot invent detail that was never rendered. What it does buy is
control of the resample: a good Lanczos + a light unsharp beats the GPU's
bilinear stretch at the same display size, and cel-shaded art with hard outlines
is the case that benefits most.

ALPHA. Resizing straight RGBA bleeds the (arbitrary) colour of fully transparent
pixels into the edge and leaves a dark halo. Premultiply, resize, unpremultiply.

BOTH COPIES. tools/bake-ron-grade.py ALWAYS re-grades from the ungraded masters
in asset-backups/ron/ and overwrites public/. If only public/ were upscaled the
next grade run would silently revert it, so this script processes the masters
too — after it, both sides are at the new resolution and the grade bake stays
correct.

NOT IDEMPOTENT — it writes meta.upscaledBy into the atlas and refuses to run
again, because a second pass would upscale the upscale.

    python3 tools/upscale-ron.py            # crop + 2x
    python3 tools/upscale-ron.py --scale 1  # crop only, no upscale
"""
import argparse
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
LIVE = ROOT / "public/assets/ron"
MASTERS = ROOT / "asset-backups/ron"
ATLAS = LIVE / "ron_anim.json"


def resample_rgba(im: Image.Image, size: tuple[int, int], sharpen: float) -> Image.Image:
    """Alpha-correct resize: premultiply -> Lanczos -> unpremultiply."""
    a = np.asarray(im.convert("RGBA"), dtype=np.float64)
    alpha = a[..., 3:4] / 255.0
    a[..., :3] *= alpha  # premultiply so transparent pixels carry no colour weight

    pre = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")
    pre = pre.resize(size, Image.LANCZOS)

    b = np.asarray(pre, dtype=np.float64)
    alpha2 = b[..., 3:4] / 255.0
    # unpremultiply; guard the divide where the pixel is fully transparent
    rgb = np.divide(b[..., :3], alpha2, out=np.zeros_like(b[..., :3]), where=alpha2 > 1e-6)
    out = np.concatenate([np.clip(rgb, 0, 255), b[..., 3:4]], axis=-1)
    res = Image.fromarray(out.astype(np.uint8), "RGBA")

    if sharpen > 0:
        # light unsharp recovers the edge crispness Lanczos softens on cel art.
        # Radius stays sub-pixel-ish at the NEW scale so it tightens outlines
        # instead of ringing them.
        res = res.filter(ImageFilter.UnsharpMask(radius=1.2, percent=int(sharpen * 100), threshold=2))
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", type=float, default=2.0, help="upscale factor (1 = crop only)")
    ap.add_argument("--quality", type=int, default=88, help="webp quality")
    ap.add_argument("--sharpen", type=float, default=0.45, help="unsharp strength, 0 to disable")
    ap.add_argument("--force", action="store_true", help="run even if already upscaled")
    args = ap.parse_args()
    S = args.scale

    atlas = json.loads(ATLAS.read_text())
    prev = atlas.get("meta", {}).get("upscaledBy")
    if prev and not args.force:
        raise SystemExit(
            f"atlas already upscaled by {prev}x — a second pass would compound it.\n"
            f"Restore {ATLAS.name} and the sheets from the .pre-upscale backup, or pass --force."
        )

    # one-time safety copy of everything this script overwrites
    backup = ROOT / "asset-backups/ron-pre-upscale"
    if not backup.exists():
        backup.mkdir(parents=True)
        for f in list(LIVE.glob("*.webp")) + [ATLAS]:
            shutil.copy2(f, backup / f.name)
        (backup / "MASTERS").mkdir()
        for f in MASTERS.glob("*.webp"):
            shutil.copy2(f, backup / "MASTERS" / f.name)
        print(f"backed up originals -> {backup.relative_to(ROOT)}")

    total_before = total_after = 0

    for sheet in atlas["sheets"]:
        name = sheet["image"]
        frames = sheet["atlas"]["frames"]

        # The atlas extent, NOT the pixel bbox: cropping to (0,0,usedW,usedH)
        # keeps every frame's x/y valid because the origin does not move.
        used_w = max(f["frame"]["x"] + f["frame"]["w"] for f in frames.values())
        used_h = max(f["frame"]["y"] + f["frame"]["h"] for f in frames.values())
        new_w, new_h = round(used_w * S), round(used_h * S)

        for folder in (LIVE, MASTERS):
            path = folder / name
            if not path.exists():
                print(f"  ! missing {path.relative_to(ROOT)} — skipped")
                continue
            im = Image.open(path).convert("RGBA")
            before = im.width * im.height
            im = im.crop((0, 0, used_w, used_h))
            if S != 1.0:
                im = resample_rgba(im, (new_w, new_h), args.sharpen)
            im.save(path, "WEBP", quality=args.quality, method=6)
            if folder is LIVE:
                total_before += before
                total_after += im.width * im.height
                print(
                    f"  {name:24s} {int(before**0.5)}²-ish  "
                    f"{Image.open(path).size}  ({path.stat().st_size // 1024}kB)"
                )

        # scale every coordinate the atlas carries
        for f in frames.values():
            for box, keys in (("frame", "xywh"), ("spriteSourceSize", "xywh")):
                for k in keys:
                    if k in f[box]:
                        f[box][k] = round(f[box][k] * S)
            f["sourceSize"]["w"] = round(f["sourceSize"]["w"] * S)
            f["sourceSize"]["h"] = round(f["sourceSize"]["h"] * S)

    # meta feeds Ron.applyScale(): s = targetH / idleBodyH. Scaling idleBodyH by
    # S halves the sprite scale, so she draws at the SAME on-screen size from a
    # texture with S× the pixels — which is the entire point.
    meta = atlas["meta"]
    for k in ("idleBodyH", "feetGap", "sourceH"):
        if k in meta:
            meta[k] = round(meta[k] * S, 3)
    meta["upscaledBy"] = round(prev or 1, 3) * S if args.force and prev else S

    ATLAS.write_text(json.dumps(atlas))
    print(
        f"\natlas rewritten. sheet pixels {total_before/1e6:.1f}MP -> {total_after/1e6:.1f}MP "
        f"({total_after/total_before:.2f}x)  |  idleBodyH {meta['idleBodyH']}"
    )


if __name__ == "__main__":
    main()
