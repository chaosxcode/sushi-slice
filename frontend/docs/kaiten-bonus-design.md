# KAITEN LOCK — hold-and-win bonus design

Replaces **Fresh Catch**. Owner call 2026-08-07: the game needs a real feature, and
redoing the math is accepted.

## Why this mechanic

At a real kaiten-zushi (conveyor-belt) bar **the plate colour tells you the price**. So
colour-coded prize plates riding a belt are not a slot convention bolted onto sushi —
they are how the restaurant actually works. The board is already a 6×6 grid, which is
exactly the shape a lock-and-respin wants, and the Heat Meter already exists as a
multiplier readout to reuse.

It also covers both things the owner asked for in one feature: symbols doing something
with multipliers (the cleaver), and hold-and-win (the plates).

## The loop

```
TRIGGER   6+ plates land on the base reveal
          -> the triggering plates LOCK, respins = 3

RESPIN    every unlocked position redraws
          any NEW plate locks and RESETS respins to 3
          no new plate -> respins - 1

END       respins hit 0            -> pay the sum of everything locked
          all 36 positions locked  -> GRAND
```

## Plate values (bet multiples)

Colour tiers, cheapest to dearest — same idea as the real plate-colour price chart.

| tier | colour | value |
|---|---|---|
| 1 | white | 0.4× |
| 2 | blue | 0.6× |
| 3 | green | 1× |
| 4 | yellow | 2× |
| 5 | orange | 3× |
| 6 | red | 5× |
| 7 | purple | 10× |
| 8 | black | 15× |
| 9 | gold | 25× |
| 10 | gold rim | 50× |
| 11 | jade | 100× |

## Prize plates (fixed awards, not progressive)

| name | value | how |
|---|---|---|
| MINI | 20× | lands as a plate |
| MINOR | 50× | lands as a plate |
| MAJOR | 500× | lands as a plate |
| **GRAND** | **5000×** | **fill all 36 positions only** |

Fixed awards, deliberately — progressives need pooled contribution the RGS does not
model here.

## The cleaver — where the multipliers live

A cleaver (`CV`) can land on any respin. When it does it **multiplies every plate
currently locked**, then locks itself and stays for the rest of the bonus (so its
multiplier is applied once, at the moment it lands, not repeatedly).

| cleaver | weight |
|---|---|
| ×2 | common |
| ×3 | uncommon |
| ×5 | rare |
| ×10 | very rare |

This is the moment that makes the feature: a ×10 landing on a board of locked golds is
the clip players share. It is also why the bonus needs its own win-magnitude spread the
way `_bonus_conc` gives the current Big Dig one.

## Entry points

| route | cost | notes |
|---|---|---|
| natural | — | 6+ plates on a base reveal |
| get bonus | ~100× | straight into the bonus, 6 starting plates |

Bonus-buy cost must be tuned by the optimizer, not guessed. The existing buy modes are
5× / 80× / 400×, so this slots between the last two.

## Math work required

This is the part that has never been touched before — every previous "new mode" was an
existing published mode being selected.

1. **New symbols** — `PL` (plate, carries a value attribute) and `CV` (cleaver, carries a
   multiplier). The current `special_symbols` has no prize-symbol concept; the SDK models
   values via the multiplier pool, so plates need their own attribute path.
2. **New reel strips** — plate-bearing strips for the bonus, plus plate density on base
   strips high enough to trigger at the target rate.
3. **New gamestate loop** — `run_kaiten()` alongside `run_freespin()`. It does NOT use
   `get_scatterpays_update_wins()`; the win is the sum of locked plates × cleaver
   multipliers. Cascades are off inside it.
4. **New events** — `kaitenStart`, `plateLock`, `respinCounter`, `cleaverHit`,
   `kaitenEnd`. The frontend vocabulary check in `verify_gates.py` counts event types, so
   it needs updating in step with the frontend.
5. **New bet mode(s)** — natural + buy, then **re-run the optimizer across ALL modes** to
   hold 96.65% with zero cross-mode spread.
6. **Re-pass `verify_gates.py`** — std-dev band, hit rate, max-win reachability, no
   win-range gaps, tail risk.
7. **Regenerate `library/publish_files/`** and **re-upload the math**.

## Decisions — LOCKED by the owner 2026-08-07

1. **Kaiten sits ALONGSIDE The Big Dig.** Brand new bonus; everything else stays exactly
   as it is. Big Dig is already tuned and passing its gates and is not to be disturbed.
2. **Name: Kaiten Lock.**
3. **Values: "sky is the limit"** — no ceiling imposed, since the math is being redone
   regardless. The 5000× GRAND above is a proposal, not a constraint.

## ⛔ STATUS: DESIGN ONLY — NO MATH CODE YET

The owner stopped the build here: *"dont do any math at all today until i say do."*
Nothing in `math-sdk/` has been touched. This document is the whole deliverable so far.

## Why this feature, against Stake's actual 3-star bar

Stake gives almost no denial feedback — the entire written response to the denial was one
reviewer writing *"poor animations"*. But they have published the bar verbatim:

> A 3-star game is engaging, player-focused, and feature-rich. It should include multiple
> game modes (typically 3–4 or more) and **a variety of payout types**. While the game can
> be complex behind the scenes, it must communicate its rules, payouts, and mechanics
> clearly and intuitively to the player. The UI should be polished and meticulous, making
> the gameplay easy to understand at a glance, **even when multiple features are present**.

Read against this game:

- **Mode count is already satisfied** — 6 published modes.
- **Payout-type variety is the real gap.** Every win in the game today is the same shape:
  scatter-pays clusters multiplied by the meter. One payout type. Hold-and-win pays as
  fixed prize sums and jackpots — a genuinely different way to be paid. That is precisely
  what this feature buys, and it is why Kaiten is the right thing to add rather than a
  seventh flavour of the existing mode.
- **Clarity is weighted as heavily as depth.** "Even when multiple features are present"
  is a warning, not a nicety: adding a feature the player cannot parse at a glance can
  LOWER the rating. **The game-info page, paytable and in-game communication for Kaiten
  are part of this feature's scope, not a follow-up.** Budget them in.
