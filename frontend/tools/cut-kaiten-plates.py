#!/usr/bin/env python3
"""
Cut the generated Kaiten plates out of their fake-transparency checkerboard.

GPT Image 2 was asked for a real alpha channel and instead RENDERED the
transparency checkerboard as pixels — the files come back mode RGB, 0%
transparent. This is the failure mode to expect from it; assume the cut is
needed rather than hoping the alpha is real.

WHY NOT JUST KEY OUT WHITE: the checkerboard is light grey and white, and so is
the rice on nine of the eleven plates (and plate 01 is a chalk-white plate). A
colour key eats the sushi. What actually separates them is TOPOLOGY, not colour —
the checkerboard is one region connected to the image border, and every white
thing in the artwork is sealed inside a black keyline. So: find light desaturated
pixels, keep only the connected components that touch the border, and call that
the background.

The 1px erode matters. The artwork is anti-aliased against the checkerboard, so
the outermost ring of object pixels is a blend of black outline and light grey.
Cutting on the binary mask alone leaves that ring behind as a pale halo, which is
invisible on a light page and obvious on this game's dark board.

    python3 tools/cut-kaiten-plates.py
"""
import glob
import os

import cv2
import numpy as np
from PIL import Image

SRC = "asset-backups/kaiten-raw"
OUT = "public/assets/kaiten"
SIZE = 512  # match the existing symbol atlas


def cut(path: str) -> Image.Image:
    rgb = np.asarray(Image.open(path).convert("RGB"))
    mx = rgb.max(axis=2).astype(np.int16)
    mn = rgb.min(axis=2).astype(np.int16)
    # the checkerboard is light AND desaturated; real art here is either
    # saturated or dark, and the black keyline is very dark
    light_grey = ((mx - mn) < 34) & (mx > 168)

    n, labels = cv2.connectedComponents(light_grey.astype(np.uint8), connectivity=4)
    border = set(labels[0, :]) | set(labels[-1, :]) | set(labels[:, 0]) | set(labels[:, -1])
    border.discard(0)
    bg = np.isin(labels, list(border))

    alpha = np.where(bg, 0, 255).astype(np.uint8)
    # pull the edge in by one pixel to drop the anti-aliased halo ring, then
    # feather it back so the cut does not look stair-stepped
    alpha = cv2.erode(alpha, np.ones((3, 3), np.uint8), iterations=1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.8)

    out = np.dstack([rgb, alpha])
    im = Image.fromarray(out, "RGBA")

    # trim to the artwork, then centre it in a square so every symbol shares one
    # frame of reference and the board does not look like it is jittering
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    side = max(im.size)
    pad = int(side * 0.04)
    canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (0, 0, 0, 0))
    canvas.paste(im, ((canvas.width - im.width) // 2, (canvas.height - im.height) // 2))
    return canvas.resize((SIZE, SIZE), Image.LANCZOS)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    for src in sorted(glob.glob(f"{SRC}/plate_*.png")):
        im = cut(src)
        name = os.path.basename(src).replace(".png", ".webp")
        im.save(f"{OUT}/{name}", "WEBP", quality=92, method=6)
        transparent = (np.asarray(im)[..., 3] < 16).mean() * 100
        print(f"  {name:16s} {im.size}  {transparent:4.1f}% transparent")


if __name__ == "__main__":
    main()


# ---------------------------------------------------------------------------
# Batch 2 came back on a FLAT GREY field rather than the fake checkerboard,
# because those prompts dropped the transparency request. Same topology trick,
# but the background colour is sampled from the corners instead of assumed to be
# light — a fixed "light and desaturated" test misses mid-grey entirely.
def cut_flat(path, centre_hole=False, tol=42):
    import numpy as np, cv2
    from PIL import Image
    rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.int16)
    h, w, _ = rgb.shape
    corners = np.array([rgb[0, 0], rgb[0, -1], rgb[-1, 0], rgb[-1, -1]])
    bgcol = np.median(corners, axis=0)
    near = (np.abs(rgb - bgcol).max(axis=2) < tol)

    n, labels = cv2.connectedComponents(near.astype(np.uint8), connectivity=4)
    keep = set(labels[0, :]) | set(labels[-1, :]) | set(labels[:, 0]) | set(labels[:, -1])
    keep.discard(0)
    bg = np.isin(labels, list(keep))

    if centre_hole:
        # the lock frame is a hollow border; its middle is painted black and has
        # to become a hole too, or a locked plate would sit behind a black square
        dark = (rgb.max(axis=2) < 60)
        n2, lab2 = cv2.connectedComponents(dark.astype(np.uint8), connectivity=4)
        mid = lab2[h // 2, w // 2]
        if mid != 0:
            bg = bg | (lab2 == mid)

    alpha = np.where(bg, 0, 255).astype(np.uint8)
    alpha = cv2.erode(alpha, np.ones((3, 3), np.uint8), iterations=1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.8)
    return Image.fromarray(np.dstack([rgb.astype(np.uint8), alpha]), "RGBA")
