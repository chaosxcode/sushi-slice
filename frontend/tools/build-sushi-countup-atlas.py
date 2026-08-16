#!/usr/bin/env python3
"""Build a Sushi Slice texture page for the recovered Zeus countup Spine rig.

The rig, attachment geometry, atlas coordinates, trim offsets, and animation
timing stay untouched. Only pixels inside the existing atlas regions change.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps


@dataclass(frozen=True)
class Region:
    name: str
    x: int
    y: int
    width: int
    height: int
    rotate: bool
    offset_x: int
    offset_y: int
    original_width: int
    original_height: int


LETTER_MAP = {
    "big_b": ("B", "big"),
    "big_i_1": ("I", "big"),
    "big_g": ("G", "big"),
    "big_w": ("W", "big"),
    "big_i_2": ("I", "big"),
    "big_n": ("N", "big"),
    "mega_m": ("M", "mega"),
    "mega_e": ("E", "mega"),
    "mega_g": ("G", "mega"),
    "mega_a": ("A", "mega"),
    "mega_w": ("W", "mega"),
    "mega_i": ("I", "mega"),
    "mega_n": ("N", "mega"),
    "super_s": ("S", "super"),
    "super_u": ("U", "super"),
    "super_p": ("P", "super"),
    "super_e_1": ("E", "super"),
    "super_r": ("R", "super"),
    "super_m": ("M", "super"),
    "super_e_2": ("E", "super"),
    "super_g": ("G", "super"),
    "super_a": ("A", "super"),
    "super_w": ("W", "super"),
    "super_i": ("I", "super"),
    "super_n": ("N", "super"),
    "epic_e": ("E", "epic"),
    "epic_p": ("P", "epic"),
    "epic_i": ("I", "epic"),
    "epic_c": ("C", "epic"),
    "epic_w": ("W", "epic"),
    "epic_i_2": ("I", "epic"),
    "epic_n": ("N", "epic"),
    "t": ("T", "total"),
    "o": ("O", "total"),
    "t_2": ("T", "total"),
    "a": ("A", "total"),
    "l": ("L", "total"),
    "total_w": ("W", "total"),
    "total_i": ("I", "total"),
    "total_n": ("N", "total"),
}


PALETTES = {
    "big": ((205, 255, 56), (53, 222, 75), (18, 245, 240)),
    "mega": ((97, 251, 255), (0, 178, 235), (255, 46, 136)),
    "super": ((255, 148, 207), (255, 31, 144), (47, 239, 244)),
    "epic": ((255, 244, 96), (255, 160, 0), (255, 46, 136)),
    "total": ((255, 247, 246), (255, 111, 178), (47, 239, 244)),
}


COMPONENT_BOXES = {
    "structure": (42, 16, 982, 608),
    "cloud_left": (80, 605, 360, 825),
    "cloud_mid": (370, 638, 645, 805),
    "cloud_right": (650, 630, 950, 805),
    "wing": (105, 817, 285, 1015),
    "lightning": (350, 800, 685, 1018),
    "sparkle": (710, 810, 940, 1018),
}


def parse_atlas(path: Path) -> tuple[str, tuple[int, int], list[Region]]:
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines:
        raise ValueError(f"Empty atlas: {path}")
    page_name = lines[0].strip()
    page_size = (0, 0)
    regions: list[Region] = []
    index = 1
    while index < len(lines) and (not lines[index].strip() or ":" in lines[index]):
        line = lines[index].strip()
        if line:
            key, value = [part.strip() for part in line.split(":", 1)]
            if key == "size":
                page_size = tuple(int(v) for v in value.split(","))  # type: ignore[assignment]
        index += 1
    while index < len(lines):
        line = lines[index]
        if not line.strip():
            index += 1
            continue
        if ":" in line:
            index += 1
            continue

        name = line.strip()
        props: dict[str, str] = {}
        index += 1
        while index < len(lines) and ":" in lines[index]:
            key, value = [part.strip() for part in lines[index].split(":", 1)]
            props[key] = value
            index += 1
        if "bounds" not in props:
            continue
        x, y, width, height = (int(v) for v in props["bounds"].split(","))
        offsets = [0, 0, width, height]
        if "offsets" in props:
            offsets = [int(v) for v in props["offsets"].split(",")]
        regions.append(
            Region(
                name=name,
                x=x,
                y=y,
                width=width,
                height=height,
                rotate=props.get("rotate", "false").lower() in {"true", "90"},
                offset_x=offsets[0],
                offset_y=offsets[1],
                original_width=offsets[2],
                original_height=offsets[3],
            )
        )
    if page_size == (0, 0):
        raise ValueError(f"Atlas page size was not found in {path}")
    return page_name, page_size, regions


def alpha_trim(image: Image.Image, padding: int = 0) -> Image.Image:
    rgba = image.convert("RGBA")
    bbox = rgba.getchannel("A").getbbox()
    if bbox is None:
        return rgba
    left = max(0, bbox[0] - padding)
    top = max(0, bbox[1] - padding)
    right = min(rgba.width, bbox[2] + padding)
    bottom = min(rgba.height, bbox[3] + padding)
    return rgba.crop((left, top, right, bottom))


def extract_components(master: Image.Image, output_dir: Path) -> dict[str, Image.Image]:
    output_dir.mkdir(parents=True, exist_ok=True)
    components: dict[str, Image.Image] = {}
    for name, box in COMPONENT_BOXES.items():
        component = alpha_trim(master.crop(box), padding=2)
        component.save(output_dir / f"{name}.png")
        components[name] = component
    return components


def contain_alpha(source: Image.Image, size: tuple[int, int], pad: float = 0.0) -> Image.Image:
    width, height = size
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    usable = (max(1, round(width * (1 - pad * 2))), max(1, round(height * (1 - pad * 2))))
    fitted = ImageOps.contain(source.convert("RGBA"), usable, Image.Resampling.LANCZOS)
    canvas.alpha_composite(fitted, ((width - fitted.width) // 2, (height - fitted.height) // 2))
    return canvas


def stretch_alpha(source: Image.Image, size: tuple[int, int]) -> Image.Image:
    return source.convert("RGBA").resize(size, Image.Resampling.LANCZOS)


def radial_glow(size: tuple[int, int], color: tuple[int, int, int], strength: int = 150) -> Image.Image:
    width, height = size
    mask = Image.new("L", size, 0)
    pixels = mask.load()
    for y in range(height):
        ny = (y - (height - 1) / 2) / max(1, height * 0.43)
        for x in range(width):
            nx = (x - (width - 1) / 2) / max(1, width * 0.43)
            radius = math.sqrt(nx * nx + ny * ny)
            falloff = max(0.0, 1.0 - radius)
            pixels[x, y] = round(strength * falloff * falloff)
    mask = mask.filter(ImageFilter.GaussianBlur(max(1, min(size) // 70)))
    out = Image.new("RGBA", size, (*color, 0))
    out.putalpha(mask)
    return out


def sparkle_field(source: Image.Image, size: tuple[int, int]) -> Image.Image:
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    placements = [
        (0.06, 0.25, 0.13, 9),
        (0.24, 0.06, 0.10, -7),
        (0.39, 0.46, 0.15, 3),
        (0.56, 0.13, 0.11, -5),
        (0.72, 0.48, 0.09, 8),
        (0.82, 0.16, 0.12, -4),
    ]
    for x_ratio, y_ratio, scale, angle in placements:
        target_width = max(1, round(size[0] * scale))
        target_height = max(1, round(source.height * target_width / source.width))
        item = source.resize((target_width, target_height), Image.Resampling.LANCZOS)
        item = item.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
        x = round(size[0] * x_ratio)
        y = round(size[1] * y_ratio)
        canvas.alpha_composite(item, (x, y))
    return canvas


def render_letter(char: str, tier: str, size: tuple[int, int], font_path: Path) -> Image.Image:
    width, height = size
    light, dark, outline = PALETTES[tier]
    outer = max(3, round(min(width, height) * 0.055))
    inner = max(2, round(outer * 0.52))
    shadow_x = max(2, round(width * 0.035))
    shadow_y = max(3, round(height * 0.05))
    max_text_width = width - outer * 2 - shadow_x - 4
    max_text_height = height - outer * 2 - shadow_y - 4

    font_size = max(8, height)
    while font_size > 7:
        font = ImageFont.truetype(str(font_path), font_size)
        bbox = font.getbbox(char, stroke_width=0)
        if bbox[2] - bbox[0] <= max_text_width and bbox[3] - bbox[1] <= max_text_height:
            break
        font_size -= 1
    font = ImageFont.truetype(str(font_path), font_size)
    bbox = font.getbbox(char)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    x = (width - text_w - shadow_x) // 2 - bbox[0]
    y = (height - text_h - shadow_y) // 2 - bbox[1]

    out = Image.new("RGBA", size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)
    draw.text(
        (x + shadow_x, y + shadow_y),
        char,
        font=font,
        fill=(3, 6, 11, 245),
        stroke_width=outer,
        stroke_fill=(3, 6, 11, 245),
    )
    draw.text((x, y), char, font=font, fill=dark, stroke_width=outer, stroke_fill=(3, 6, 11, 255))
    draw.text((x, y), char, font=font, fill=dark, stroke_width=inner, stroke_fill=(*outline, 255))

    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).text((x, y), char, font=font, fill=255)
    gradient = Image.new("RGBA", size)
    gp = gradient.load()
    for row in range(height):
        t = row / max(1, height - 1)
        mix = min(1.0, max(0.0, t * 1.15))
        color = tuple(round(light[i] * (1 - mix) + dark[i] * mix) for i in range(3))
        for col in range(width):
            gp[col, row] = (*color, 255)
    out.alpha_composite(Image.composite(gradient, Image.new("RGBA", size), mask))

    shine_mask = mask.transform(size, Image.Transform.AFFINE, (1, 0, 0, 0, 1, max(1, height // 22)))
    shine_mask = ImageChops.subtract(mask, shine_mask).filter(ImageFilter.GaussianBlur(0.6))
    shine = Image.new("RGBA", size, (255, 255, 255, 105))
    shine.putalpha(shine_mask.point(lambda value: round(value * 0.42)))
    out.alpha_composite(shine)
    return out


def full_region_image(
    region: Region,
    components: dict[str, Image.Image],
    font_path: Path,
) -> Image.Image:
    full_size = (region.original_width, region.original_height)
    if region.name in LETTER_MAP:
        char, tier = LETTER_MAP[region.name]
        return render_letter(char, tier, full_size, font_path)
    if region.name == "structure":
        return stretch_alpha(components["structure"], full_size)
    if region.name == "structure_glow":
        return radial_glow(full_size, (47, 239, 244), 150)
    if region.name == "total_back_glow":
        return radial_glow(full_size, (255, 46, 136), 170)
    if region.name == "wing":
        return contain_alpha(components["wing"], full_size, pad=0.015)
    if region.name == "lightning":
        vertical = components["lightning"].rotate(90, resample=Image.Resampling.BICUBIC, expand=True)
        return contain_alpha(vertical, full_size, pad=0.01)
    if region.name == "sparkle":
        return contain_alpha(components["sparkle"], full_size, pad=0.27)
    if region.name == "total_sparkles":
        return sparkle_field(components["sparkle"], full_size)

    cloud_sources = {
        "cloud_1": "cloud_left",
        "cloud_2": "cloud_mid",
        "cloud_3": "cloud_right",
        "total_cloud_1": "cloud_left",
        "total_cloud_2": "cloud_right",
        "total_cloud_3": "cloud_mid",
        "total_cloud_4": "cloud_left",
    }
    if region.name in cloud_sources:
        return contain_alpha(components[cloud_sources[region.name]], full_size, pad=0.005)
    raise KeyError(f"No replacement recipe for atlas region {region.name}")


def trim_for_region(full: Image.Image, region: Region) -> Image.Image:
    top = region.original_height - region.offset_y - region.height
    box = (region.offset_x, top, region.offset_x + region.width, top + region.height)
    if box[0] < 0 or box[1] < 0 or box[2] > full.width or box[3] > full.height:
        raise ValueError(f"Trim box is outside full image for {region.name}: {box} vs {full.size}")
    return full.crop(box)


def pack_region(page: Image.Image, region: Region, trim: Image.Image) -> None:
    if trim.size != (region.width, region.height):
        raise ValueError(f"Wrong trim size for {region.name}: {trim.size}")
    packed = trim.rotate(90, resample=Image.Resampling.BICUBIC, expand=True) if region.rotate else trim
    expected = (region.height, region.width) if region.rotate else (region.width, region.height)
    if packed.size != expected:
        raise ValueError(f"Wrong packed size for {region.name}: {packed.size} != {expected}")
    page.alpha_composite(packed, (region.x, region.y))


def validate_page(page: Image.Image, page_size: tuple[int, int], regions: list[Region]) -> dict[str, object]:
    if page.size != page_size or page.mode != "RGBA":
        raise ValueError(f"Unexpected output page: {page.mode} {page.size}")
    missing_alpha: list[str] = []
    for region in regions:
        packed_width, packed_height = (
            (region.height, region.width) if region.rotate else (region.width, region.height)
        )
        if region.x + packed_width > page.width or region.y + packed_height > page.height:
            raise ValueError(f"Packed region is outside page: {region.name}")
        crop = page.crop((region.x, region.y, region.x + packed_width, region.y + packed_height))
        if crop.getchannel("A").getbbox() is None:
            missing_alpha.append(region.name)
    if missing_alpha:
        raise ValueError(f"Blank output regions: {', '.join(missing_alpha)}")
    return {
        "page_size": list(page_size),
        "mode": page.mode,
        "region_count": len(regions),
        "letter_region_count": len(LETTER_MAP),
        "decorative_region_count": len(regions) - len(LETTER_MAP),
        "blank_regions": missing_alpha,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument("--master", type=Path, required=True)
    parser.add_argument("--font", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--crops-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()

    atlas_path = args.source_dir / "countup_tiers.atlas"
    json_path = args.source_dir / "countup_tiers.json"
    page_name, page_size, regions = parse_atlas(atlas_path)
    if page_name != "countup_tiers.png":
        raise ValueError(f"Unexpected source atlas page name: {page_name}")
    if len(regions) != 54:
        raise ValueError(f"Expected 54 atlas regions, found {len(regions)}")

    master = Image.open(args.master).convert("RGBA")
    components = extract_components(master, args.crops_dir)
    page = Image.new("RGBA", page_size, (0, 0, 0, 0))
    for region in regions:
        full = full_region_image(region, components, args.font)
        trim = trim_for_region(full, region)
        pack_region(page, region, trim)

    report = validate_page(page, page_size, regions)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    page.save(args.output_dir / page_name, optimize=True)
    shutil.copy2(atlas_path, args.output_dir / atlas_path.name)
    shutil.copy2(json_path, args.output_dir / json_path.name)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
