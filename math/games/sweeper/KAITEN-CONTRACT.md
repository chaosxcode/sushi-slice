# KAITEN LOCK — the math/frontend contract

**This file is the law for the math build.** The frontend is already written and
verified against it (`hoardsweeper/src/books.ts`, `src/kaiten.ts`,
`tools/qa-kaiten-books.ts`). If the math emits anything different, the bonus
renders wrong or silently pays a number the animation never showed.

Do not change the event shapes to suit the SDK. Where they are awkward, adapt
the emitter, not the contract.

---

## 1. Owner decisions (locked, 2026-08-14)

| # | Decision |
|---|---|
| 1 | **Sits ALONGSIDE The Big Dig.** Big Dig's mechanics and its 3+ chest trigger are NOT to change. |
| 2 | **No new base symbol.** Do NOT add a plate symbol to the base strips. |
| 3 | **Natural trigger = 6+ Golden Bentos (SC) on the base reveal.** 3–5 chests still means Big Dig. |
| 4 | **Trigger rate ≈ 1 in 250** (owner said "1 in 200/300 sounds realistic"). |
| 5 | **"Sky is the limit" — keep it HIGH / EXTREME volatility.** The Grand is not capped at the design doc's 5,000×. |
| 6 | Buy cost: **100× placeholder**, to be settled during optimization. |

### Why 6+ chests needs its own strip (measured, do not re-derive)

At current base density (per-tile SC ≈ 1.256%) on 36 tiles:

| chests | frequency |
|---|---|
| 3+ | 1 in 96 ← Big Dig today |
| 4+ | 1 in 942 |
| 5+ | 1 in 11,761 |
| 6+ | **1 in 181,110** ← unusable as-is |

Raising density until 6+ hits 1-in-250 needs **3.4× more chests**, which drags
3+ to **1 in 5** and destroys Big Dig. **So the base strips must not change.**

**The mechanism instead:** a dedicated `kaiten` distribution with its own
chest-rich strip and a quota, exactly as the existing `wincap` bucket already
uses the rich `WCAP` strip to force an outcome the base strips would never
produce. The quota sets the observed rate; the strip only has to make 6+ chests
*reachable* within that bucket.

---

## 2. Events — EXACT shapes

Amounts are **hundredths of bet** (`40` = 0.4×), matching every other event in
this game. `index` is the running book index and must be unbroken across the
whole book.

```python
{"index": i, "type": "kaitenStart",
 "locks": [KaitenCell, ...],   # the triggering plates, >= 6
 "respins": 3, "cells": 36}

{"index": i, "type": "kaitenLock",
 "locks": [KaitenCell, ...]}   # new plates this respin, NEVER empty

{"index": i, "type": "kaitenRespin",
 "left": int,                  # respins remaining AFTER this respin
 "reset": bool}                # True = a lock reset it to 3

{"index": i, "type": "kaitenCleaver",
 "mult": 2|3|5|10,
 "totalMult": int}             # running PRODUCT after this cleaver

{"index": i, "type": "kaitenEnd",
 "totalWin": int,              # hundredths of bet, the whole bonus award
 "grand": bool,                # all 36 filled
 "filled": int,                # cells locked at the end
 "totalMult": int}
```

`KaitenCell`:

```python
{"tile": 0..35,                # row-major, row 0 top, col 0 left
 "value": int,                 # hundredths of bet
 "art": "plate_01".."plate_11" | "jp_mini" | "jp_minor" | "jp_major",
 "jackpot": "mini"|"minor"|"major"}   # OMIT the key entirely for a price plate
```

### Ordering rules
* The segment opens with exactly one `kaitenStart` and closes with exactly one
  `kaitenEnd`.
* A `kaitenLock` is always followed by a `kaitenRespin` with `reset: True`.
* A dry respin emits `kaitenRespin` with `reset: False` and `left` one lower.
* `left` never goes negative.
* A tile is never locked twice.

---

## 3. Prize tables — copy these values exactly

They already exist in `hoardsweeper/src/books.ts` as `KAITEN_PLATES` and
`KAITEN_JACKPOTS`. The frontend derives a plate's LOOK from `art`, so a value
must always be worn as its matching art.

```python
KAITEN_PLATES = [   # (art, value in hundredths of bet)
    ("plate_01",    40), ("plate_02",    60), ("plate_03",   100),
    ("plate_04",   200), ("plate_05",   300), ("plate_06",   500),
    ("plate_07",  1000), ("plate_08",  1500), ("plate_09",  2500),
    ("plate_10",  5000), ("plate_11", 10000),
]

KAITEN_JACKPOTS = {  # key: (art, value, lands_as_a_cell)
    "mini":  ("jp_mini",    2000, True),
    "minor": ("jp_minor",   5000, True),
    "major": ("jp_major",  50000, True),
    "grand": ("jp_grand", 1500000, False),  # = 15,000x. fill-all-36 ONLY.
}
```

`grand` must NEVER appear as a landed cell. It is awarded only by filling all
36, and rides on `kaitenEnd.totalWin`.

### Why the GRAND is the max win (measured 2026-08-14 — do not re-derive)

With the ladder above, a board that fills COMPLETELY averages only ~114x:

| cells filled | avg base award | with a x10 cleaver |
|---|---|---|
| 8 (typical) | 25x | 254x |
| 22 (long) | 70x | 698x |
| **36 (full)** | **114x** | 1,141x |

The plates cannot reach the ceiling on their own, so **the Grand IS the top
end.** The owner asked for "sky is the limit" and high/extreme volatility, so
the Grand is the game's max win: **15,000x = 1,500,000 in book units**. Filling
all 36 is the jackpot moment, not a mid-sized prize.

This needs no change to `wincap`, keeps one ceiling across every mode, and keeps
the advertised max win at 15,000x — the number already on the Stake listing and
in the frontend's `MODES` table.

NOTE: the frontend's `KAITEN_JACKPOTS` in books.ts must carry the same 1500000.
It shipped with the design doc's 500000 placeholder; update it in step.

---

## 4. The money rule — the single most important invariant

```
totalWin = GRAND                        if all 36 cells filled
totalWin = (sum of every locked value) * (product of every cleaver)   otherwise
```

and then, at the book level:

```
finalWin == payoutMultiplier            (already true for every other mode)
```

The frontend animates the plates and then pays `payoutMultiplier`. If these
disagree, the player watches one number and is paid another. **This is the
failure a reviewer catches.**

A cleaver multiplies everything **already locked at the moment it lands**, then
locks itself. It is applied once, not repeatedly.

---

## 5. The loop

```
TRIGGER   6+ chests on the base reveal  ->  those positions become the starting
                                            plates, locked. respins = 3.
RESPIN    a new plate locks             ->  respins reset to 3
          no new plate                  ->  respins - 1
          a cleaver may land            ->  multiplies everything locked
END       respins hit 0                 ->  pay sum * mult
          all 36 locked                 ->  pay GRAND
```

Cascades/tumbles are OFF inside the bonus. It does NOT use
`get_scatterpays_update_wins()` — the win is the plates, not symbol clusters.

---

## 6. Modes

| mode | cost | notes |
|---|---|---|
| `feature_kaiten` | 100× (provisional) | buy: starts already in the bonus |
| natural | — | inside `base_standard` / `base_xl` / `base_rally` at ~1 in 250 |

The buy book still opens with a `reveal` (the frontend reads the round's MODE,
and therefore its win cap, from `reveal.mode`) and still closes with
`setTotalWin` + `finalWin`.

**Mode naming:** published files are `base_standard`, `base_xl`, `base_rally`,
`feature_deepscan`, `feature_bigdig`, `feature_nightdig`, and now
`feature_kaiten`. The frontend's `MODES` table in `books.ts` uses exactly these.
(A rename in commit 942ca41 once left `verify_gates.py` checking only 2 of 6
modes — see its header comment. Keep the names in step.)

---

## 7. Volatility

Owner wants HIGH/EXTREME. Concretely:
* the plate ladder is steep on purpose (0.4× to 100×) — keep the top plates rare;
* the Grand is the headline, and "sky is the limit" means it is NOT pinned to
  the doc's 5,000×;
* the binding constraint is the tail-risk gate, not taste:
  `P(>=5000x) <= 1e-2` and `P(>=10000x) <= 2e-2`, cost-scaled.
  `feature_nightdig` currently sits at P5=3.2e-03, so there is headroom.
* **Do not exceed the global `wincap` (15,000×)** without raising it
  deliberately in `game_config.py` — `run_spin` clamps per-mode and the
  frontend clamps to `MODES[mode].maxWinX`. If Kaiten needs a bigger ceiling,
  raise BOTH, and say so.

---

## 8. Definition of done

1. `python games/sweeper/verify_gates.py` passes **all 7 modes**, exits 0.
2. A validator confirms every emitted kaiten book obeys §2/§3/§4.
3. RTP 96.65% across all modes, cross-mode spread < 0.5%.
4. Real books play in the browser with zero console errors.

**Do NOT run the full optimizer until the small-sim validation passes.** The
history in `STATUS.md` shows the optimizer failing to converge when a bonus
cannot reach its target; find that out on a 10k sim, not a 90-minute one.
