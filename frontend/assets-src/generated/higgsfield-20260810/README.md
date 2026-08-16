# Sushi Countup Spine Reskin Source

Generated through Higgsfield on 2026-08-10.

- Model: `gpt_image_2`
- Quality: `low`
- Resolution: `1k`
- Aspect ratio: `1:1`
- Exact charged cost: `0.5` credits
- Higgsfield job: `ee59e258-b3af-4094-91fe-5f0aeb3e4463`
- Source output: `countup-components-master-gpt-image-2-low.png`
- Chroma-keyed source: `countup-components-master-alpha.png`
- Deterministic crops: `component-crops/`
- Atlas validation: `atlas-build-report.json`

## Reference images

1. `/home/x/Desktop/zeus/countup_tiers.png` — component and silhouette reference.
2. `/home/x/Desktop/Gold Digga Reskin - Sushi Slice/base-desktop.png` — game-world and palette reference.
3. `docs/kaiten-style-reference.png` — outlined sushi illustration reference.
4. `public/assets/ui/win_epic_plaque.webp` — steel/neon material reference.
5. `public/assets/ui/win_epic_letters.webp` — tier-letter visual-language reference.

## Final generation prompt

```text
Use case: stylized-concept
Asset type: source component sheet for a 2D browser slot-game Spine texture-atlas reskin.

Input images:
1. Zeus countup tier atlas: use only as a guide to the kinds of separate animation components needed and their bold readable silhouettes.
2. Sushi Slice game screen: match its punk sushi world, hot-pink and electric-cyan palette, black ink contours, and dark industrial accents.
3. Sushi icon style reference: match its clean, thick-outlined, cel-shaded cartoon rendering.
4. Existing Sushi Slice epic plaque: match its dark steel, neon trim, angular construction, and polished game-asset finish.
5. Existing Sushi Slice epic letters: match their hot-pink, cyan-edge, heavy black-shadow visual language, but DO NOT generate any letters or words.

Create ONE square production game-asset component sheet on a perfectly flat solid pure #0000FF chroma-key background. The background must be one exact uniform color with no texture, gradient, lighting variation, shadow, floor, or reflection. Do not use #0000FF anywhere in the assets.

Arrange clearly separated, non-overlapping pieces with generous blue space between them:
- Across the upper half: one large front-facing sushi service-pass arch / compact Japanese sushi-counter celebration structure, with a wide open center. It should replace a classical temple silhouette while fitting Sushi Slice: dark brushed steel and black nori-like panels, angular cleaver-inspired corners, hot-pink neon piping, electric-cyan highlights, a few acid-green micro accents. Strong symmetrical silhouette, fully visible.
- Across the lower half: three distinct opaque cel-shaded rice-steam puff clusters, each isolated and fully visible; one single cleaver-fin ornament suitable for mirroring; one compact diagonal neon cutting-slash bolt; and one small star/sparkle burst cluster.

Style: polished 2D casino-game illustration, punk sushi comic art, thick crisp near-black outlines, controlled cel shading, readable at small size, production asset rather than concept-art scene. Opaque shapes and crisp cutout edges.

Constraints: no text, no letters, no numbers, no logos, no character, no person, no mascot, no poster composition, no scene, no UI mockup, no sushi food icons, no item touching another item, no object cropped by the canvas, no cast shadows outside objects, no glow bleeding into the blue background, no watermark.
```

## Rebuild

```bash
python3 tools/build-sushi-countup-atlas.py \
  --source-dir /home/x/Desktop/zeus \
  --master assets-src/generated/higgsfield-20260810/countup-components-master-alpha.png \
  --font public/assets/fonts/Bungee.ttf \
  --output-dir public/assets/spine/countup_tiers_sushi \
  --crops-dir assets-src/generated/higgsfield-20260810/component-crops \
  --report assets-src/generated/higgsfield-20260810/atlas-build-report.json
```

The build script preserves the recovered atlas page dimensions, region names,
rotations, trim offsets, and skeleton attachment geometry. It renders the 40
tier glyphs deterministically so generated spelling cannot drift.
