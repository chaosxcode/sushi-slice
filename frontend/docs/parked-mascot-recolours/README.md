# PARKED — bonus mascot recolour

Owner call 2026-08-07: *"save it for later ... not a terrible idea but maybe not now."*
**Nothing is wired up.** These files are moved OUT of `public/` on purpose so they
cannot ship by accident.

`_comparison.png` — original + the four variants side by side.

## How it works

`tools/recolor-ron.py` shifts ONLY her hot-pink accent (hair bow, cleaver
splatter, apron X, boot soles, bandage flecks). Skin, the white apron, the black
top and the cyan hair streak all sit below the saturation threshold, which is why
she still reads as the same character instead of a palette-swapped stranger.

It recolours her ACTUAL art, so she stays exactly on-model and it costs no
Higgsfield credits.

## If picking this up

- Recommendation was **gold** — reads as "premium round", ties to the jackpot
  plate stacks and the Grand, and is the one colour not already doing a job on
  the bonus screen. Jade was runner-up but fights the wasabi symbol. **Avoid ice:**
  her hair streak is already cyan, so the accent stops being an accent.
- Run it across all seven sheets (idle/roar/thumbs/slump/slam/alert/faint), not
  just the still — `python3 tools/recolor-ron.py --variant gold --all-sheets`.
- **It will not show much until the sprite-sheet playback is fixed.** The bonus
  currently uses a single still frame because stepping `background-position` by
  percentage through her 10x6 grid lands between frame boundaries and rendered
  her torn in half. A correct 2D CSS sprite needs explicit per-frame keyframes.
