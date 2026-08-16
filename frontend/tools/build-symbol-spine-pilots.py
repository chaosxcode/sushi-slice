#!/usr/bin/env python3
"""Build deterministic Spine 4.2 pilot rigs from the approved sushi symbols.

The original WebPs are never modified.  Editable layer PNGs and provenance are
kept under assets-src; compact runtime JSON/atlas/PNG bundles go to public.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
SYMBOLS = ROOT / "public/assets/symbols"
SOURCE_OUT = ROOT / "assets-src/generated/symbol-spine-pilots"
# Version the production URL whenever a previously uploaded path may be cached
# by the Stake CDN. v2 fixes the original root-absolute deployment and avoids
# reusing any cached misses from that package.
RUNTIME_OUT = ROOT / "public/assets/spine/symbol_pilots_v2"
CANVAS = 512
ORIGIN = (CANVAS / 2, CANVAS / 2)


def world(point: tuple[float, float]) -> tuple[float, float]:
    return point[0] - ORIGIN[0], ORIGIN[1] - point[1]


def source(symbol: str) -> Image.Image:
    return Image.open(SYMBOLS / f"{symbol}.webp").convert("RGBA")


def masked(
    image: Image.Image,
    polygon: list[tuple[int, int]],
    cutouts: list[list[tuple[int, int]]] | None = None,
) -> Image.Image:
    mask = Image.new("L", image.size, 0)
    draw = ImageDraw.Draw(mask)
    draw.polygon(polygon, fill=255)
    for cutout in cutouts or []:
        draw.polygon(cutout, fill=0)
    alpha = Image.new("L", image.size)
    alpha.point(lambda _v: 0)
    alpha = Image.eval(image.getchannel("A"), lambda value: value)
    alpha = Image.composite(alpha, Image.new("L", image.size, 0), mask)
    result = image.copy()
    result.putalpha(alpha)
    return result


def masked_many(image: Image.Image, polygons: list[list[tuple[int, int]]]) -> Image.Image:
    mask = Image.new("L", image.size, 0)
    draw = ImageDraw.Draw(mask)
    for polygon in polygons:
        draw.polygon(polygon, fill=255)
    result = image.copy()
    result.putalpha(Image.composite(image.getchannel("A"), Image.new("L", image.size, 0), mask))
    return result


def band(image: Image.Image, top: int, bottom: int) -> Image.Image:
    result = image.copy()
    alpha = image.getchannel("A")
    clip = Image.new("L", image.size, 0)
    ImageDraw.Draw(clip).rectangle((0, top, CANVAS, bottom), fill=255)
    result.putalpha(Image.composite(alpha, Image.new("L", image.size, 0), clip))
    return result


def drawn_layer(draw_fn) -> Image.Image:
    scale = 4
    image = Image.new("RGBA", (CANVAS * scale, CANVAS * scale), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(image), scale)
    return image.resize((CANVAS, CANVAS), Image.Resampling.LANCZOS)


def crop_layer(image: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int]]:
    bbox = image.getbbox()
    if bbox is None:
        raise ValueError("generated an empty Spine layer")
    return image.crop(bbox), bbox


def pack(parts: dict[str, Image.Image], padding: int = 3) -> tuple[Image.Image, dict[str, tuple[int, int, int, int]]]:
    cropped = {name: crop_layer(image) for name, image in parts.items()}
    ordered = sorted(cropped.items(), key=lambda item: item[1][0].height, reverse=True)
    max_width = 1024
    x = y = padding
    row_height = 0
    placements: dict[str, tuple[int, int, int, int]] = {}
    for name, (image, _bbox) in ordered:
        if x + image.width + padding > max_width:
            x = padding
            y += row_height + padding
            row_height = 0
        placements[name] = (x, y, image.width, image.height)
        x += image.width + padding
        row_height = max(row_height, image.height)
    used_width = max(x, max((px + pw + padding for px, _py, pw, _ph in placements.values()), default=1))
    used_height = y + row_height + padding

    def power_of_two(value: int) -> int:
        return 1 << max(0, (value - 1).bit_length())

    atlas = Image.new("RGBA", (power_of_two(used_width), power_of_two(used_height)), (0, 0, 0, 0))
    for name, (image, _bbox) in cropped.items():
        px, py, _pw, _ph = placements[name]
        atlas.paste(image, (px, py))
    return atlas, placements


def bone(name: str, parent: str | None = None, at: tuple[float, float] = (0, 0), parent_at: tuple[float, float] = (0, 0)) -> dict:
    item: dict[str, object] = {"name": name, "x": round(at[0] - parent_at[0], 2), "y": round(at[1] - parent_at[1], 2)}
    if parent:
        item["parent"] = parent
    return item


def attachment(bbox: tuple[int, int, int, int], bone_at: tuple[float, float]) -> dict:
    left, top, right, bottom = bbox
    center = world(((left + right) / 2, (top + bottom) / 2))
    return {
        "x": round(center[0] - bone_at[0], 2),
        "y": round(center[1] - bone_at[1], 2),
        "width": right - left,
        "height": bottom - top,
    }


def rotate(*keys: tuple[float, float]) -> list[dict]:
    return [{"time": time, "value": value} for time, value in keys]


def translate(*keys: tuple[float, float, float]) -> list[dict]:
    return [{"time": time, "x": x, "y": y} for time, x, y in keys]


def scale(*keys: tuple[float, float, float]) -> list[dict]:
    return [{"time": time, "x": x, "y": y} for time, x, y in keys]


def write_rig(
    rig_id: str,
    source_symbol: str,
    parts: dict[str, Image.Image],
    bones: list[dict],
    slots: list[dict],
    attachments: dict[str, tuple[str, tuple[float, float]]],
    animations: dict,
    notes: list[str],
) -> None:
    source_dir = SOURCE_OUT / rig_id
    layer_dir = source_dir / "layers"
    runtime_dir = RUNTIME_OUT / rig_id
    layer_dir.mkdir(parents=True, exist_ok=True)
    runtime_dir.mkdir(parents=True, exist_ok=True)

    bboxes: dict[str, tuple[int, int, int, int]] = {}
    for name, image in parts.items():
        cropped, bbox = crop_layer(image)
        cropped.save(layer_dir / f"{name}.png", optimize=True)
        bboxes[name] = bbox

    atlas_image, placements = pack(parts)
    page_name = f"{rig_id}.png"
    atlas_image.save(runtime_dir / page_name, optimize=True)
    atlas_lines = [
        page_name,
        f"size: {atlas_image.width},{atlas_image.height}",
        "format: RGBA8888",
        "filter: Linear,Linear",
        "repeat: none",
    ]
    for name in sorted(placements):
        x, y, width, height = placements[name]
        atlas_lines += [
            name,
            "  rotate: false",
            f"  xy: {x}, {y}",
            f"  size: {width}, {height}",
            f"  orig: {width}, {height}",
            "  offset: 0, 0",
            "  index: -1",
        ]
    (runtime_dir / f"{rig_id}.atlas").write_text("\n".join(atlas_lines) + "\n")

    skin: dict[str, dict] = {}
    for slot_name, (part_name, bone_at) in attachments.items():
        skin[slot_name] = {part_name: attachment(bboxes[part_name], bone_at)}
    digest = hashlib.sha256(json.dumps(animations, sort_keys=True).encode()).hexdigest()[:16]
    data = {
        "skeleton": {
            "hash": digest,
            "spine": "4.2.101",
            "x": -256,
            "y": -256,
            "width": 512,
            "height": 512,
            "images": "./",
            "audio": "",
        },
        "bones": bones,
        "slots": slots,
        "skins": [{"name": "default", "attachments": skin}],
        "animations": animations,
    }
    (runtime_dir / f"{rig_id}.json").write_text(json.dumps(data, indent=2) + "\n")
    provenance = {
        "rig": rig_id,
        "source": f"public/assets/symbols/{source_symbol}.webp",
        "source_sha256": hashlib.sha256((SYMBOLS / f"{source_symbol}.webp").read_bytes()).hexdigest(),
        "runtime": "Spine 4.2.101 JSON + atlas",
        "animations": sorted(animations),
        "layers": sorted(parts),
        "notes": notes,
    }
    (source_dir / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")


def build_wasabi() -> None:
    original = source("L1")
    body = original.copy()
    body_draw = ImageDraw.Draw(body)
    green = (190, 239, 0, 255)
    body_draw.ellipse((102, 225, 232, 357), fill=green)
    body_draw.ellipse((266, 219, 395, 357), fill=green)

    def eye(bounds: tuple[int, int, int, int]) -> Image.Image:
        def paint(draw: ImageDraw.ImageDraw, s: int) -> None:
            box = tuple(v * s for v in bounds)
            draw.ellipse(box, fill=(255, 255, 255, 255), outline=(4, 4, 4, 255), width=10 * s)
        return drawn_layer(paint)

    def pupil(bounds: tuple[int, int, int, int]) -> Image.Image:
        return drawn_layer(lambda draw, s: draw.ellipse(tuple(v * s for v in bounds), fill=(3, 3, 3, 255)))

    eye_l_at = world((168, 292))
    eye_r_at = world((331, 288))
    pupil_l_at = world((191, 300))
    pupil_r_at = world((313, 299))
    parts = {
        "body": body,
        "eye_l": eye((112, 239, 224, 349)),
        "eye_r": eye((276, 230, 387, 349)),
        "pupil_l": pupil((172, 273, 210, 328)),
        "pupil_r": pupil((294, 273, 333, 326)),
    }
    bones = [
        bone("root"),
        bone("body", "root"),
        bone("eye_l", "body", eye_l_at),
        bone("eye_r", "body", eye_r_at),
        bone("pupil_l", "eye_l", pupil_l_at, eye_l_at),
        bone("pupil_r", "eye_r", pupil_r_at, eye_r_at),
    ]
    slots = [
        {"name": "body", "bone": "body", "attachment": "body"},
        {"name": "eye_l", "bone": "eye_l", "attachment": "eye_l"},
        {"name": "eye_r", "bone": "eye_r", "attachment": "eye_r"},
        {"name": "pupil_l", "bone": "pupil_l", "attachment": "pupil_l"},
        {"name": "pupil_r", "bone": "pupil_r", "attachment": "pupil_r"},
    ]
    blink = scale((0, 1, 1), (1.72, 1, 1), (1.80, 1, 0.08), (1.89, 1, 1), (3.38, 1, 1), (3.46, 1, 0.08), (3.55, 1, 1), (4.4, 1, 1))
    animations = {
        "alive": {
            "bones": {
                "body": {
                    "rotate": rotate((0, -1.2), (1.1, 1.2), (2.2, -1.2), (3.3, 1.2), (4.4, -1.2)),
                    "scale": scale((0, 1, 1), (1.1, 1.025, 0.985), (2.2, 1, 1), (3.3, 0.985, 1.025), (4.4, 1, 1)),
                },
                "eye_l": {"scale": blink},
                "eye_r": {"scale": blink},
                "pupil_l": {"translate": translate((0, -3, 0), (0.9, 5, 1), (2.1, -4, -1), (3.1, 4, 0), (4.4, -3, 0))},
                "pupil_r": {"translate": translate((0, -3, 0), (0.9, 5, 1), (2.1, -4, -1), (3.1, 4, 0), (4.4, -3, 0))},
            }
        },
        "pop": {
            "bones": {
                "body": {"scale": scale((0, 0.7, 0.7), (0.18, 1.16, 1.16), (0.34, 0.96, 0.96), (0.5, 1, 1))},
                "eye_l": {"scale": scale((0, 1, 0.1), (0.18, 1.12, 1.18), (0.5, 1, 1))},
                "eye_r": {"scale": scale((0, 1, 0.1), (0.18, 1.12, 1.18), (0.5, 1, 1))},
            }
        },
    }
    write_rig("wasabi", "L1", parts, bones, slots, {
        "body": ("body", (0, 0)),
        "eye_l": ("eye_l", eye_l_at),
        "eye_r": ("eye_r", eye_r_at),
        "pupil_l": ("pupil_l", pupil_l_at),
        "pupil_r": ("pupil_r", pupil_r_at),
    }, animations, ["Independent eye bones, gaze bones, blink squash, whole-body breathing."])


def build_tuna() -> None:
    original = source("H2")
    tuna = masked(original, [(18, 245), (24, 171), (95, 101), (202, 57), (321, 75), (429, 145), (494, 239), (494, 321), (452, 366), (368, 418), (323, 416), (267, 372), (205, 335), (137, 294), (75, 255)])
    rice = masked(original, [(40, 220), (112, 245), (202, 300), (288, 357), (337, 399), (376, 403), (488, 319), (494, 371), (448, 419), (369, 453), (274, 440), (178, 413), (92, 357), (48, 292)])
    parts = {"rice": rice, "tuna": tuna}
    bones = [bone("root"), bone("rice", "root"), bone("tuna", "root")]
    slots = [
        {"name": "rice", "bone": "rice", "attachment": "rice"},
        {"name": "tuna", "bone": "tuna", "attachment": "tuna"},
    ]
    animations = {
        "assemble": {
            "bones": {
                "tuna": {
                    "translate": translate((0, -12, 180), (0.43, 3, -10), (0.57, 0, 11), (0.72, 0, 0)),
                    "rotate": rotate((0, -10), (0.43, 2), (0.57, -1.5), (0.72, 0)),
                },
                "rice": {"scale": scale((0, 0.94, 0.94), (0.43, 1.08, 0.9), (0.61, 0.98, 1.04), (0.78, 1, 1))},
            }
        },
        "wiggle": {
            "bones": {
                "tuna": {
                    "translate": translate((0, 0, 0), (0.75, 0, 3), (1.5, 0, 0), (2.25, 0, 3), (3, 0, 0)),
                    "rotate": rotate((0, -1.2), (0.75, 1.2), (1.5, -1.2), (2.25, 1.2), (3, -1.2)),
                },
                "rice": {"scale": scale((0, 1, 1), (1.5, 1.015, 0.985), (3, 1, 1))},
            }
        },
    }
    write_rig("tuna", "H2", parts, bones, slots, {"rice": ("rice", (0, 0)), "tuna": ("tuna", (0, 0))}, animations, ["Separate tuna and rice attachments; reveal animation drops and settles the topping."])


def build_cleavers() -> None:
    original = source("H4")
    left = masked(original, [(15, 101), (128, 24), (164, 27), (346, 267), (289, 343), (258, 338), (220, 366), (147, 454), (113, 483), (86, 478), (65, 454), (68, 413), (143, 316), (178, 294)])
    right = masked(original, [(497, 101), (384, 24), (348, 27), (166, 267), (223, 343), (254, 338), (292, 366), (365, 454), (399, 483), (426, 478), (447, 454), (444, 413), (369, 316), (334, 294)])

    def glint(draw: ImageDraw.ImageDraw, s: int) -> None:
        cx, cy = 256 * s, 271 * s
        points = [(cx, cy - 36 * s), (cx + 7 * s, cy - 8 * s), (cx + 37 * s, cy), (cx + 7 * s, cy + 8 * s), (cx, cy + 36 * s), (cx - 7 * s, cy + 8 * s), (cx - 37 * s, cy), (cx - 7 * s, cy - 8 * s)]
        draw.polygon(points, fill=(255, 250, 165, 255))
        draw.ellipse((cx - 8 * s, cy - 8 * s, cx + 8 * s, cy + 8 * s), fill=(255, 255, 255, 255))

    parts = {"left": left, "right": right, "glint": drawn_layer(glint)}
    left_at = world((207, 318))
    right_at = world((305, 318))
    bones = [bone("root"), bone("left", "root", left_at), bone("right", "root", right_at), bone("glint", "root")]
    slots = [
        {"name": "left", "bone": "left", "attachment": "left"},
        {"name": "right", "bone": "right", "attachment": "right"},
        {"name": "glint", "bone": "glint", "attachment": "glint", "blend": "additive", "color": "ffffff00"},
    ]
    animations = {
        "assemble": {
            "bones": {
                "left": {"translate": translate((0, -130, 105), (0.45, 8, -5), (0.62, -3, 2), (0.78, 0, 0)), "rotate": rotate((0, -28), (0.45, 3), (0.62, -1), (0.78, 0))},
                "right": {"translate": translate((0, 130, 105), (0.45, -8, -5), (0.62, 3, 2), (0.78, 0, 0)), "rotate": rotate((0, 28), (0.45, -3), (0.62, 1), (0.78, 0))},
                "glint": {"scale": scale((0, 0.1, 0.1), (0.45, 1.25, 1.25), (0.72, 0.1, 0.1))},
            },
            "slots": {"glint": {"rgba": [{"time": 0, "color": "ffffff00"}, {"time": 0.38, "color": "ffffffff"}, {"time": 0.72, "color": "ffffff00"}]}},
        },
        "clack": {
            "bones": {
                "left": {"rotate": rotate((0, -1.5), (0.72, 1), (0.88, -2.5), (1.03, 0), (1.8, -1.5))},
                "right": {"rotate": rotate((0, 1.5), (0.72, -1), (0.88, 2.5), (1.03, 0), (1.8, 1.5))},
                "glint": {"scale": scale((0, 0.1, 0.1), (0.82, 0.1, 0.1), (0.9, 0.85, 0.85), (1.05, 0.1, 0.1), (1.8, 0.1, 0.1))},
            },
            "slots": {"glint": {"rgba": [{"time": 0, "color": "ffffff00"}, {"time": 0.82, "color": "ffffff00"}, {"time": 0.9, "color": "ffffffff"}, {"time": 1.05, "color": "ffffff00"}, {"time": 1.8, "color": "ffffff00"}]}},
        },
    }
    write_rig("cleavers", "H4", parts, bones, slots, {
        "left": ("left", left_at), "right": ("right", right_at), "glint": ("glint", (0, 0)),
    }, animations, ["Each cleaver is an independent rigid attachment with a clash glint slot."])


def build_octopus() -> None:
    original = source("H3")
    parts = {
        "bottom": band(original, 330, 511),
        "middle": band(original, 186, 360),
        "tip": band(original, 0, 218),
        # Small overlapping caps render above the articulated strips. They keep
        # the two joints covered during rotation without baking the arm flat.
        "joint_bottom": band(original, 318, 378),
        "joint_tip": band(original, 174, 244),
    }
    bottom_at = world((256, 430))
    middle_at = world((256, 340))
    tip_at = world((256, 202))
    bones = [
        bone("root"),
        bone("bottom", "root", bottom_at),
        bone("middle", "bottom", middle_at, bottom_at),
        bone("tip", "middle", tip_at, middle_at),
    ]
    slots = [
        {"name": "bottom", "bone": "bottom", "attachment": "bottom"},
        {"name": "middle", "bone": "middle", "attachment": "middle"},
        {"name": "tip", "bone": "tip", "attachment": "tip"},
        {"name": "joint_bottom", "bone": "bottom", "attachment": "joint_bottom"},
        {"name": "joint_tip", "bone": "middle", "attachment": "joint_tip"},
    ]
    animations = {
        "sway": {
            "bones": {
                "bottom": {"rotate": rotate((0, -1.5), (1.2, 1.5), (2.4, -1.5), (3.6, 1.5), (4.8, -1.5))},
                "middle": {"rotate": rotate((0, 2.5), (1.2, -3), (2.4, 2.5), (3.6, -3), (4.8, 2.5))},
                "tip": {"rotate": rotate((0, -4), (1.2, 5), (2.4, -4), (3.6, 5), (4.8, -4))},
            }
        },
        "snap": {
            "bones": {
                "bottom": {"rotate": rotate((0, -5), (0.2, 3), (0.38, -1), (0.62, 0))},
                "middle": {"rotate": rotate((0, 9), (0.2, -6), (0.38, 2), (0.62, 0))},
                "tip": {"rotate": rotate((0, -13), (0.2, 9), (0.38, -3), (0.62, 0))},
            }
        },
    }
    write_rig("octopus", "H3", parts, bones, slots, {
        "bottom": ("bottom", bottom_at), "middle": ("middle", middle_at), "tip": ("tip", tip_at),
        "joint_bottom": ("joint_bottom", bottom_at), "joint_tip": ("joint_tip", middle_at),
    }, animations, ["Three overlapping rigid segments plus two joint covers form a chained arm pilot; editor-weighted mesh is the production upgrade path."])


def build_ikura() -> None:
    original = source("H1")
    bowl = masked(original, [(18, 220), (72, 248), (164, 278), (256, 295), (355, 278), (446, 245), (494, 218), (490, 388), (424, 460), (323, 489), (178, 478), (72, 430), (25, 355)])
    roe = masked(original, [(22, 235), (42, 150), (92, 76), (178, 22), (312, 25), (431, 78), (492, 166), (490, 278), (421, 313), (318, 326), (206, 319), (100, 292), (30, 260)])
    parts = {"bowl": bowl, "roe": roe}
    bones = [bone("root"), bone("bowl", "root"), bone("roe", "root")]
    slots = [{"name": "bowl", "bone": "bowl", "attachment": "bowl"}, {"name": "roe", "bone": "roe", "attachment": "roe"}]
    animations = {
        "pour": {"bones": {
            "roe": {"translate": translate((0, 0, 165), (0.38, 0, -9), (0.54, 0, 7), (0.7, 0, 0)), "scale": scale((0, 0.76, 0.76), (0.38, 1.08, 0.9), (0.7, 1, 1))},
            "bowl": {"scale": scale((0, 0.9, 0.9), (0.38, 1.05, 0.94), (0.7, 1, 1))},
        }},
        "bubble": {"bones": {
            "roe": {"translate": translate((0, 0, 0), (0.9, 0, 4), (1.8, 0, 0), (2.7, 0, 4), (3.6, 0, 0)), "rotate": rotate((0, -0.8), (1.8, 0.8), (3.6, -0.8)), "scale": scale((0, 1, 1), (1.8, 1.018, 0.99), (3.6, 1, 1))},
            "bowl": {"scale": scale((0, 1, 1), (1.8, 1.008, 0.994), (3.6, 1, 1))},
        }},
    }
    write_rig("ikura", "H1", parts, bones, slots, {"bowl": ("bowl", (0, 0)), "roe": ("roe", (0, 0))}, animations, ["Roe mound and nori bowl are independent attachments; eggs pour in and softly bubble."])


def build_tamago() -> None:
    original = source("H5")
    strap_poly = [(158, 104), (243, 63), (365, 116), (365, 440), (302, 449), (278, 334), (224, 326), (191, 421), (161, 401)]
    egg = masked(original, [(18, 170), (58, 122), (223, 70), (315, 63), (461, 110), (494, 177), (484, 270), (407, 320), (286, 349), (165, 368), (65, 315), (20, 248)], [strap_poly])
    rice = masked(original, [(38, 230), (122, 245), (250, 278), (385, 244), (486, 224), (476, 365), (414, 421), (288, 448), (153, 438), (66, 382)])
    strap = masked(original, strap_poly)
    parts = {"rice": rice, "egg": egg, "strap": strap}
    bones = [bone("root"), bone("rice", "root"), bone("egg", "root"), bone("strap", "root")]
    slots = [{"name": "rice", "bone": "rice", "attachment": "rice"}, {"name": "egg", "bone": "egg", "attachment": "egg"}, {"name": "strap", "bone": "strap", "attachment": "strap"}]
    animations = {
        "wrap": {"bones": {
            "rice": {"translate": translate((0, 0, -110), (0.42, 0, 7), (0.65, 0, 0))},
            "egg": {"translate": translate((0, 0, 145), (0.42, 0, -8), (0.65, 0, 0)), "rotate": rotate((0, -5), (0.42, 1.5), (0.65, 0))},
            "strap": {"scale": scale((0, 1, 0.03), (0.44, 1.04, 1.08), (0.68, 1, 1))},
        }},
        "soft": {"bones": {
            "egg": {"translate": translate((0, 0, 0), (1.25, 0, 3), (2.5, 0, 0)), "rotate": rotate((0, -0.7), (1.25, 0.7), (2.5, -0.7))},
            "rice": {"scale": scale((0, 1, 1), (1.25, 1.01, 0.99), (2.5, 1, 1))},
        }},
    }
    write_rig("tamago", "H5", parts, bones, slots, {"rice": ("rice", (0, 0)), "egg": ("egg", (0, 0)), "strap": ("strap", (0, 0))}, animations, ["Rice, omelette, and nori strap assemble on three independent bones."])


def build_soy() -> None:
    original = source("L2")
    cap = masked(original, [(18, 298), (76, 276), (145, 306), (174, 349), (155, 410), (83, 443), (33, 417)])
    fish = masked(original, [(118, 280), (183, 167), (276, 104), (405, 69), (486, 183), (454, 249), (489, 326), (424, 387), (300, 430), (177, 403), (133, 359)])
    parts = {"fish": fish, "cap": cap}
    cap_at = world((148, 350))
    bones = [bone("root"), bone("fish", "root"), bone("cap", "fish", cap_at)]
    slots = [{"name": "fish", "bone": "fish", "attachment": "fish"}, {"name": "cap", "bone": "cap", "attachment": "cap"}]
    animations = {
        "cap_on": {"bones": {
            "fish": {"translate": translate((0, 110, 40), (0.42, -5, 0), (0.64, 0, 0)), "rotate": rotate((0, 7), (0.42, -1), (0.64, 0))},
            "cap": {"translate": translate((0, -95, 0), (0.45, 7, 0), (0.66, 0, 0)), "rotate": rotate((0, -35), (0.45, 9), (0.66, 0))},
        }},
        "swim": {"bones": {
            "fish": {"translate": translate((0, -2, 0), (1, 3, 3), (2, -2, 0)), "rotate": rotate((0, -1.4), (1, 1.4), (2, -1.4))},
            "cap": {"rotate": rotate((0, -1), (1, 1.8), (2, -1))},
        }},
    }
    write_rig("soy", "L2", parts, bones, slots, {"fish": ("fish", (0, 0)), "cap": ("cap", cap_at)}, animations, ["Fish bottle and red cap are separate; the cap twists into place before a swimming idle."])


def build_chopsticks() -> None:
    original = source("L3")
    stick_a = masked_many(original, [
        [(126, 52), (177, 18), (218, 43), (258, 179), (222, 207), (174, 91)],
        [(275, 365), (315, 367), (360, 472), (333, 494), (305, 480), (266, 405)],
    ])
    stick_b = masked_many(original, [
        [(307, 38), (348, 20), (386, 48), (310, 187), (272, 202), (289, 95)],
        [(187, 365), (228, 370), (220, 438), (205, 491), (174, 479), (180, 425)],
    ])
    sleeve = masked(original, [(176, 158), (211, 149), (258, 191), (293, 163), (337, 197), (347, 231), (282, 435), (251, 420), (218, 433), (139, 407)])
    parts = {"stick_a": stick_a, "stick_b": stick_b, "sleeve": sleeve}
    a_at = world((250, 205)); b_at = world((270, 205))
    bones = [bone("root"), bone("stick_a", "root", a_at), bone("stick_b", "root", b_at), bone("sleeve", "root")]
    slots = [{"name": "stick_a", "bone": "stick_a", "attachment": "stick_a"}, {"name": "stick_b", "bone": "stick_b", "attachment": "stick_b"}, {"name": "sleeve", "bone": "sleeve", "attachment": "sleeve"}]
    animations = {
        "drop": {"bones": {
            "stick_a": {"translate": translate((0, -70, 150), (0.4, 6, -5), (0.62, 0, 0)), "rotate": rotate((0, -16), (0.4, 2), (0.62, 0))},
            "stick_b": {"translate": translate((0, 70, 150), (0.4, -6, -5), (0.62, 0, 0)), "rotate": rotate((0, 16), (0.4, -2), (0.62, 0))},
            "sleeve": {"scale": scale((0, 0.65, 0.65), (0.4, 1.08, 1.08), (0.62, 1, 1))},
        }},
        "tap": {"bones": {
            "stick_a": {"rotate": rotate((0, -1.8), (0.7, 1.4), (0.86, -2.4), (1.05, 0), (1.8, -1.8))},
            "stick_b": {"rotate": rotate((0, 1.8), (0.7, -1.4), (0.86, 2.4), (1.05, 0), (1.8, 1.8))},
        }},
    }
    write_rig("chopsticks", "L3", parts, bones, slots, {"stick_a": ("stick_a", a_at), "stick_b": ("stick_b", b_at), "sleeve": ("sleeve", (0, 0))}, animations, ["Both chopsticks move independently behind the paper sleeve."])


def build_fishbones() -> None:
    original = source("L4")
    head = masked(original, [(18, 245), (68, 157), (137, 120), (182, 130), (201, 252), (180, 374), (112, 393), (51, 353)])
    spine = masked(original, [(164, 205), (232, 183), (321, 187), (389, 232), (388, 294), (319, 325), (229, 329), (164, 304)])
    tail = masked(original, [(350, 204), (424, 153), (494, 144), (480, 255), (494, 369), (424, 350), (351, 294)])
    head_at = world((184, 256)); spine_at = world((190, 256)); tail_at = world((374, 256))
    bones = [bone("root"), bone("spine", "root", spine_at), bone("head", "spine", head_at, spine_at), bone("tail", "spine", tail_at, spine_at)]
    slots = [{"name": "head", "bone": "head", "attachment": "head"}, {"name": "spine", "bone": "spine", "attachment": "spine"}, {"name": "tail", "bone": "tail", "attachment": "tail"}]
    animations = {
        "assemble": {"bones": {
            "head": {"translate": translate((0, -130, 15), (0.42, 7, 0), (0.64, 0, 0)), "rotate": rotate((0, -13), (0.42, 2), (0.64, 0))},
            "spine": {"scale": scale((0, 0.18, 1), (0.45, 1.08, 1), (0.66, 1, 1))},
            "tail": {"translate": translate((0, 130, 15), (0.42, -7, 0), (0.64, 0, 0)), "rotate": rotate((0, 18), (0.42, -3), (0.64, 0))},
        }},
        "rattle": {"bones": {
            "head": {"rotate": rotate((0, -2), (0.8, 2), (1.6, -2))},
            "spine": {"rotate": rotate((0, 0.7), (0.4, -0.8), (0.8, 0.7), (1.2, -0.8), (1.6, 0.7))},
            "tail": {"rotate": rotate((0, -5), (0.4, 6), (0.8, -5), (1.2, 6), (1.6, -5))},
        }},
    }
    write_rig("fishbones", "L4", {"head": head, "spine": spine, "tail": tail}, bones, slots, {"head": ("head", head_at), "spine": ("spine", spine_at), "tail": ("tail", tail_at)}, animations, ["Head, rib cage, and tail are separate chain bones; the tail drives a skeletal rattle."])


def build_bento() -> None:
    original = source("SC")
    sparkles = masked_many(original, [[(18, 121), (72, 121), (72, 205), (18, 205)], [(435, 72), (494, 72), (494, 151), (435, 151)], [(424, 187), (494, 187), (494, 259), (424, 259)]])
    lid = masked(original, [(70, 104), (109, 66), (381, 19), (443, 45), (470, 122), (442, 218), (362, 241), (142, 235), (83, 199)])
    food = masked(original, [(59, 222), (116, 168), (229, 142), (370, 141), (451, 206), (463, 294), (405, 340), (271, 350), (133, 335), (60, 286)])
    case = masked(original, [(60, 250), (114, 225), (443, 226), (476, 278), (467, 465), (410, 493), (120, 493), (79, 456)])
    parts = {"case": case, "lid": lid, "food": food, "sparkles": sparkles}
    bones = [bone("root"), bone("case", "root"), bone("lid", "root"), bone("food", "root"), bone("sparkles", "root")]
    slots = [{"name": "lid", "bone": "lid", "attachment": "lid"}, {"name": "food", "bone": "food", "attachment": "food"}, {"name": "case", "bone": "case", "attachment": "case"}, {"name": "sparkles", "bone": "sparkles", "attachment": "sparkles", "blend": "additive"}]
    animations = {
        "open": {"bones": {
            "case": {"translate": translate((0, 0, -120), (0.42, 0, 8), (0.65, 0, 0))},
            "lid": {"translate": translate((0, 0, 150), (0.42, 0, -7), (0.65, 0, 0)), "rotate": rotate((0, -7), (0.42, 1.5), (0.65, 0))},
            "food": {"scale": scale((0, 0.2, 0.2), (0.42, 1.12, 1.12), (0.67, 1, 1))},
            "sparkles": {"scale": scale((0, 0.05, 0.05), (0.5, 1.25, 1.25), (0.78, 1, 1))},
        }},
        "glimmer": {"bones": {
            "food": {"translate": translate((0, 0, 0), (1.3, 0, 3), (2.6, 0, 0))},
            "sparkles": {"rotate": rotate((0, -8), (1.3, 8), (2.6, -8)), "scale": scale((0, 0.72, 0.72), (0.65, 1.2, 1.2), (1.3, 0.72, 0.72), (1.95, 1.2, 1.2), (2.6, 0.72, 0.72))},
        }},
    }
    write_rig("bento", "SC", parts, bones, slots, {name: (name, (0, 0)) for name in parts}, animations, ["Case, food, lid, and additive sparkle layer assemble into the scatter."])


def build_fugu() -> None:
    original = source("PP")
    body = masked(original, [(67, 180), (132, 122), (230, 100), (341, 122), (418, 198), (420, 369), (337, 461), (220, 494), (111, 450), (57, 352)])
    fin = masked(original, [(30, 217), (78, 214), (112, 269), (89, 315), (32, 308)])
    tail = masked(original, [(382, 220), (438, 205), (481, 242), (470, 292), (480, 343), (430, 371), (382, 333)])
    fumes = masked_many(original, [[(95, 45), (183, 45), (183, 146), (95, 146)], [(174, 18), (288, 18), (288, 154), (174, 154)], [(276, 48), (374, 48), (374, 151), (276, 151)]])
    fin_at = world((92, 272)); tail_at = world((402, 286))
    bones = [bone("root"), bone("body", "root"), bone("fin", "body", fin_at), bone("tail", "body", tail_at), bone("fumes", "root")]
    slots = [{"name": "fin", "bone": "fin", "attachment": "fin"}, {"name": "body", "bone": "body", "attachment": "body"}, {"name": "tail", "bone": "tail", "attachment": "tail"}, {"name": "fumes", "bone": "fumes", "attachment": "fumes", "blend": "additive"}]
    animations = {
        "poof": {"bones": {
            "body": {"scale": scale((0, 0.45, 0.45), (0.22, 1.18, 1.18), (0.4, 0.94, 0.94), (0.58, 1, 1)), "rotate": rotate((0, -9), (0.22, 4), (0.58, 0))},
            "fin": {"rotate": rotate((0, -25), (0.24, 14), (0.58, 0))},
            "tail": {"rotate": rotate((0, 28), (0.24, -16), (0.58, 0))},
            "fumes": {"translate": translate((0, 0, -35), (0.35, 0, 8), (0.64, 0, 0)), "scale": scale((0, 0.2, 0.2), (0.35, 1.2, 1.2), (0.64, 1, 1))},
        }},
        "toxic": {"bones": {
            "body": {"scale": scale((0, 1, 1), (1.15, 1.035, 1.035), (2.3, 1, 1)), "rotate": rotate((0, -1), (1.15, 1), (2.3, -1))},
            "fin": {"rotate": rotate((0, -5), (0.58, 6), (1.15, -5), (1.73, 6), (2.3, -5))},
            "tail": {"rotate": rotate((0, 7), (0.58, -8), (1.15, 7), (1.73, -8), (2.3, 7))},
            "fumes": {"translate": translate((0, 0, -2), (1.15, 0, 6), (2.3, 0, -2)), "scale": scale((0, 0.9, 0.9), (1.15, 1.08, 1.08), (2.3, 0.9, 0.9))},
        }},
    }
    write_rig("fugu", "PP", {"body": body, "fin": fin, "tail": tail, "fumes": fumes}, bones, slots, {"body": ("body", (0, 0)), "fin": ("fin", fin_at), "tail": ("tail", tail_at), "fumes": ("fumes", (0, 0))}, animations, ["Body, fin, tail, and toxic fume layer animate independently."])


def main() -> None:
    for builder in (
        build_wasabi, build_tuna, build_cleavers, build_octopus,
        build_ikura, build_tamago, build_soy, build_chopsticks,
        build_fishbones, build_bento, build_fugu,
    ):
        builder()
    print(f"built 11 Spine symbol rigs in {RUNTIME_OUT}")


if __name__ == "__main__":
    main()
