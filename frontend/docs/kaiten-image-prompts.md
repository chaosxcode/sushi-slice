# KAITEN LOCK — image generation prompts

For pasting straight into Higgsfield on the site (free unlimited GPT Image 2 — the MCP
bills credits, so generate there, not through the tool).

---

## READ THIS FIRST — three rules that will save you a regeneration round

**1. NEVER let it bake text into the art.** Every prompt below ends with "no text, no
numbers, no letters, no writing" on purpose. The game draws plate values, multipliers and
respin counts as live text on top, because the value has to change per symbol and the art
has to work in every language. This is exactly why the current `SC` bento with "FS"
stamped on it is a problem — don't repeat it. GPT Image 2 is also unreliable at text: it
produced "DIGG**G**A" on a previous logo run.

**2. Ask for transparent PNG explicitly — GPT Image 2 will do it.** Every prompt below
ends with an alpha-channel instruction. Say it in words; do not assume the tool defaults to
it. This replaces the old chroma-key workflow entirely — no keying, no green fringe, no
losing the green and jade plates to their own background colour.

**2b. ATTACH `kaiten-style-reference.png` TO EVERY GENERATION.** Six existing symbols on a
neutral grey field, showing the outline weight, cel shading, highlight shape and saturation
the board already uses. Every prompt carries a line telling the model to copy the style and
NOT the subject — without that it will try to put sushi on your empty plates.

**3. Square, centred, with margin.** Generate 1024×1024, subject centred, ~8% empty
margin all round. The game downsizes to 512×512 and a symbol that touches the edge gets
clipped by the tile.

---

## THE STYLE BLOCK — paste this into every prompt

Keep it identical every time. Consistency across symbols is most of what makes a slot
board look professional.

```
STYLE: bold black outline cartoon sticker art, flat cel shading with simple hard-edged
highlights, thick uniform black keyline around the whole object, saturated candy colours,
chunky friendly proportions, clean vector-like finish, casino slot game symbol, single
object centred with generous margin, soft neon pink and cyan rim light,
1024x1024, no text, no numbers, no letters, no writing, no watermark
```

---

# A. THE PRIZE PLATES — the core of the feature

Top-down view, so the plate reads as a clean disc with an open centre the game can draw
the value into. Plate colour is the price tier, exactly like a real kaiten-zushi bar.

**Generate 11 times, swapping only the two colour words.**

```
A single round ceramic sushi plate seen from directly above, perfectly circular.
The outer rim is glazed [RIM COLOUR] with a subtle traditional Japanese seigaiha wave
pattern pressed into it. The inner centre of the plate is smooth, flat and empty in a
lighter [CENTRE COLOUR], with a soft glossy sheen and one crisp white highlight arc at the
upper left. Nothing sits on the plate. Clean empty centre.

STYLE: bold black outline cartoon sticker art, flat cel shading with simple hard-edged
highlights, thick uniform black keyline around the whole object, saturated candy colours,
chunky friendly proportions, clean vector-like finish, casino slot game symbol, single
object centred with generous margin, soft neon pink and cyan rim light,
1024x1024, no text, no numbers, no letters, no writing, no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

| tier | value | RIM COLOUR | CENTRE COLOUR |
|---|---|---|---|
| 1 | 0.4× | chalk white | soft ivory |
| 2 | 0.6× | sky blue | pale ice blue |
| 3 | 1× | leaf green | pale mint |
| 4 | 2× | warm yellow | pale cream yellow |
| 5 | 3× | bright orange | pale peach |
| 6 | 5× | crimson red | soft blush pink |
| 7 | 10× | deep violet purple | pale lilac |
| 8 | 15× | glossy black | charcoal grey |
| 9 | 25× | polished gold | pale champagne |
| 10 | 50× | polished gold with an engraved double rim | pale champagne |
| 11 | 100× | deep jade green with gold inlay | pale jade |

All eleven fully written out, nothing to substitute, in
**`kaiten-plate-prompts.txt`** — use that file to generate, this table is just the
reference for what each tier is.

---

# B. PRIZE PLATES — MINI / MINOR / MAJOR

Same disc silhouette so they read as part of the same family, but unmistakably richer.
Still no text — the game writes the name and value.

**MINI**
```
A single round ceramic sushi plate seen from directly above, perfectly circular.
Polished bronze rim with a simple engraved border, smooth empty centre in warm pale
copper, one crisp white highlight arc at the upper left. A few tiny sparkle glints around
the rim. Nothing sits on the plate.

[STYLE BLOCK]
Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

**MINOR**
```
A single round ceramic sushi plate seen from directly above, perfectly circular.
Polished silver rim with an ornate engraved wave border, smooth empty centre in pale cool
platinum, one crisp white highlight arc at the upper left. Small sparkle glints around the
rim. Nothing sits on the plate.

[STYLE BLOCK]
Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

**MAJOR**
```
A single round ceramic sushi plate seen from directly above, perfectly circular.
Ornate polished gold rim with deep engraved filigree and four small red gemstones set
evenly around it, smooth empty centre in pale champagne gold, bright white highlight arc
at the upper left, radiating sparkle glints. Nothing sits on the plate.

[STYLE BLOCK]
Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

---

# C. THE GRAND — full-board award

The single richest object in the game. It should feel like it outranks everything.

```
A single round ceremonial sushi plate seen from directly above, perfectly circular.
Deep jade green glaze with heavy ornate gold filigree around the entire rim, inlaid with
glowing pink and cyan gemstones. The smooth empty centre is pale luminous jade with an
inner golden ring. Radiant light bursts and sparkle glints emanate outward from behind the
plate. Nothing sits on the plate. Clean empty centre.

STYLE: bold black outline cartoon sticker art, flat cel shading with simple hard-edged
highlights, thick uniform black keyline around the whole object, saturated candy colours,
chunky friendly proportions, clean vector-like finish, casino slot game symbol, single
object centred with generous margin, soft neon pink and cyan rim light,
1024x1024, no text, no numbers, no letters, no writing, no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

---

# D. THE CLEAVER MULTIPLIER — the moment that sells the feature

Must be instantly distinct from the existing `H4` crossed-cleaver symbol, because this one
means something completely different. Single blade, glowing, dynamic angle.

```
A single large butcher's cleaver seen at a dynamic diagonal angle, blade pointing up to
the right. Polished chrome blade with a bright cyan edge glow and motion-streak sparkle,
neon pink wrapped handle, small pink blossom charm hanging from the handle ring. An
energetic burst of neon pink and cyan light radiates from behind the blade. Below the
blade is a clean empty dark rounded banner shape with a thin gold border and nothing
written on it.

STYLE: bold black outline cartoon sticker art, flat cel shading with simple hard-edged
highlights, thick uniform black keyline around the whole object, saturated candy colours,
chunky friendly proportions, clean vector-like finish, casino slot game symbol, single
object centred with generous margin, soft neon pink and cyan rim light,
1024x1024, no text, no numbers, no letters, no writing, no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

The empty banner is deliberate — the game prints "x2" / "x5" / "x10" into it, so one
piece of art covers every multiplier.

---

# E. THE LOCK FRAME — shown around a plate once it locks

Transparent like the rest — the hollow centre must be transparent too, not filled, since a
plate sits inside it.

```
A square decorative frame border only, hollow in the middle, with the centre completely
empty. Ornate thin gold corner brackets at the four corners joined by a glowing
neon pink energy line along each edge, with small cyan sparkle glints at the corners.
Front-on flat view, perfectly square, symmetrical.

STYLE: bold black outline cartoon sticker art, flat cel shading, clean vector-like finish,
casino slot game UI frame, centred, 1024x1024, no text, no numbers, no letters, no
writing, no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
(The centre of the frame must also be empty and transparent, not filled.)
```

---

# F. THE CONVEYOR BELT — bonus furniture

A horizontal strip that sits under the board during the bonus and sells the kaiten idea.
Generate **wide, not square**.

```
A horizontal conveyor belt seen from a low three-quarter angle, running left to right
across the whole frame. Dark textured rubber belt with evenly spaced slats, brushed steel
side rails with rounded rivets, and a thin neon pink light strip running along the front
edge of the rail casting a soft glow. Empty belt with nothing on it. Seamlessly tileable
left and right edges.

STYLE: bold black outline cartoon art, flat cel shading with simple hard-edged highlights,
saturated colours, clean vector-like finish, casino slot game UI element, neon pink and
cyan lighting, 1536x512 wide banner, no text, no numbers, no letters, no writing,
no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

---

# G. BONUS BACKGROUND — the Kaiten Lock scene

You mentioned wanting a separate plate for bonus rounds. This is that. It must be
**darker and calmer than the base night market**, because 36 glowing plates will be sitting
on top of it and the board has to stay readable.

```
The interior of a neon-lit Japanese conveyor-belt sushi restaurant at night, seen straight
on in one-point perspective down the length of the counter. A long kaiten conveyor belt
recedes into the distance. Dark moody interior, deep indigo and near-black, lit only by
magenta and cyan neon signage reflecting in the polished counter and wet floor. Hanging
paper lanterns glowing softly. Steam drifting. Heavily blurred depth of field with the
centre of the frame kept dark, simple and uncluttered.

STYLE: anime background art, bold graphic shapes, cel shaded, saturated neon magenta and
cyan against deep indigo shadow, cinematic, no characters, no people,
1920x1080 landscape, no text, no numbers, no letters, no writing, no watermark
```

Generate a **1080x1920 portrait** version too, same prompt with the orientation swapped —
the game swaps plates on rotate (`night_p` / `night_l`).

---

# H. THE FEATURE LOGO — generate WITHOUT the words

GPT Image 2 misspells. Do **not** ask it for "KAITEN LOCK". Generate the empty badge and
the game sets the type in the real game font.

```
An ornate empty horizontal badge or banner shape for a casino game feature title.
Deep lacquer black plaque with a heavy polished gold border and ornate Japanese wave
filigree at both ends, two small crossed cleavers as a crest at the top centre, glowing
neon pink outer edge glow and cyan sparkle glints. The entire centre of the plaque is
completely empty, smooth and flat with nothing on it.

STYLE: bold black outline cartoon sticker art, flat cel shading, saturated candy colours,
clean vector-like finish, casino slot game logo plate, centred, 1536x768 wide,
no text, no numbers, no letters, no writing, no watermark

Transparent background. Output a PNG with a true alpha channel and NO background
whatsoever - no colour, no gradient, no drop shadow, no ground plane. Fully cut out
with clean edges, floating on nothing.
```

---

## What to send back

Drop the finished files anywhere and tell me where. Naming that will save a round trip:

```
plate_01.png ... plate_11.png     (the 11 colour tiers, in the table's order)
plate_mini.png  plate_minor.png  plate_major.png  plate_grand.png
cleaver_mult.png
lock_frame.png
belt.png
bg_kaiten_l.png  bg_kaiten_p.png
badge_kaiten.png
```

I will check the alpha is genuinely clean (GPT Image 2 sometimes returns a near-white matte
instead of real transparency, which looks fine on a light page and shows as a grey box on
the dark board), trim and centre each one, size them to 512×512 to match the existing
symbols, and bake them into the atlas. `tools/key-chroma.py` from the logo work is the
fallback if any come back with a baked background.
