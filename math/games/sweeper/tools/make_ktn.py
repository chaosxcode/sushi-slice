"""Generate reels/KTN.csv — the KAITEN LOCK chest-rich forcing strip.

Contract §1.4: the kaiten bucket must be able to produce 6+ SC on a 36-tile
board with a probability high enough that rejection sampling converges fast.

Per-tile SC rate is chosen by solving the binomial explicitly:
    P(6+ chests) = 1 - sum_{k=0..5} C(36,k) p^k (1-p)^(36-k)
Target band 0.25-0.50; p = 0.13 gives P(6+) ~= 0.324.

Shape matches every other strip in reels/: 300 rows x 6 columns = 1800 cells.
Deterministic (fixed seed) so the strip is reproducible.

Run:  env/bin/python3 games/sweeper/tools/make_ktn.py
"""

import os
import random
from math import comb

ROWS = 300
COLS = 6
SEED = 20260814
TARGET_SC = 0.13  # per-tile chest rate

# Non-SC filler mix. The board is still shown to the player, so keep a sane
# spread: some pipe dilution, lows dominant, highs rare (volatility lives in the
# kaiten plate ladder, not in base clusters). Weights are relative.
FILLER = {
    "PP": 18,
    "L4": 15, "L3": 14, "L1": 13, "L2": 12,
    "H5": 8, "H4": 6, "H3": 5, "H2": 4, "H1": 2,
}


def p_at_least(k: int, p: float, n: int = 36) -> float:
    return 1.0 - sum(comb(n, i) * p**i * (1 - p) ** (n - i) for i in range(k))


def main() -> None:
    rng = random.Random(SEED)
    names = list(FILLER)
    weights = [FILLER[n] for n in names]

    total = ROWS * COLS
    n_sc = round(total * TARGET_SC)
    cells = ["SC"] * n_sc + rng.choices(names, weights=weights, k=total - n_sc)
    rng.shuffle(cells)

    out = os.path.join(os.path.dirname(__file__), "..", "reels", "KTN.csv")
    out = os.path.normpath(out)
    with open(out, "w") as fh:
        for r in range(ROWS):
            fh.write(",".join(cells[r * COLS : (r + 1) * COLS]) + "\n")

    achieved = n_sc / total
    print(f"wrote {out}: {ROWS} rows x {COLS} cols = {total} cells")
    print(f"SC cells   : {n_sc}")
    print(f"SC rate    : {achieved:.5f}  (target {TARGET_SC})")
    for k in (3, 4, 5, 6, 7, 8):
        print(f"P({k}+ chests on 36 tiles) = {p_at_least(k, achieved):.4f}")


if __name__ == "__main__":
    main()
