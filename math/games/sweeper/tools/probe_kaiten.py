"""probe_kaiten.py — direct KAITEN LOCK loop probe.

Runs run_kaiten() N times against a real GameState (no create_books, no sim
harness, no optimizer) and checks, on EVERY round:
  * §2 event ordering: one kaitenStart .. one kaitenEnd, lock always followed by
    a reset respin, dry respins decrement, `left` never negative, no tile locked
    twice, indices unbroken;
  * §3 tables: every value/art pair is on the ladder, jackpots wear their art,
    `grand` never lands as a cell;
  * §4 money: totalWin == GRAND if filled==36 else sum(locked)*product(cleavers)
    (clamped at the mode cap), AND the win manager's freegame bucket matches
    kaitenEnd.totalWin exactly — i.e. finalWin == payoutMultiplier at book level.

Run: env/bin/python3 games/sweeper/tools/probe_kaiten.py [rounds]
"""
import os
import sys
import random
import statistics
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(GAME))
sys.path.insert(0, ROOT)
sys.path.insert(0, GAME)

from gamestate import (  # noqa: E402
    GameState, KAITEN_CELLS, KAITEN_PLATES, KAITEN_JACKPOTS, KAITEN_GRAND,
    KAITEN_START_RESPINS,
)
from game_config import GameConfig  # noqa: E402

PLATE_SET = {(a, v) for a, v in KAITEN_PLATES}
JP_SET = {(a, v, k) for k, (a, v) in KAITEN_JACKPOTS.items()}


class Probe:
    """Minimal book stand-in: collects events without the library machinery."""

    def __init__(self):
        self.events = []
        self.payout_multiplier = 0.0

    def add_event(self, e):
        self.events.append(e)


def check_stream(events, cap_cents):
    """Return (errors, filled, total_win, total_mult, grand)."""
    errs = []
    if not events or events[0]["type"] != "kaitenStart":
        return ["segment does not open with kaitenStart"], 0, 0, 1, False
    if events[-1]["type"] != "kaitenEnd":
        errs.append("segment does not close with kaitenEnd")
    if sum(1 for e in events if e["type"] == "kaitenStart") != 1:
        errs.append("more than one kaitenStart")
    if sum(1 for e in events if e["type"] == "kaitenEnd") != 1:
        errs.append("more than one kaitenEnd")

    for i, e in enumerate(events):
        if e["index"] != i:
            errs.append(f"index break at {i}: {e['index']}")

    used = set()
    locked_sum = 0
    mult = 1
    respins = None

    def cells(e):
        nonlocal locked_sum
        for c in e["locks"]:
            if not isinstance(c["tile"], int) or not (0 <= c["tile"] < KAITEN_CELLS):
                errs.append(f"tile out of range: {c['tile']}")
            if c["tile"] in used:
                errs.append(f"tile locked twice: {c['tile']}")
            used.add(c["tile"])
            if "jackpot" in c:
                if (c["art"], c["value"], c["jackpot"]) not in JP_SET:
                    errs.append(f"bad jackpot cell {c}")
            else:
                if (c["art"], c["value"]) not in PLATE_SET:
                    errs.append(f"bad plate cell {c}")
            if c["art"] == "jp_grand" or c.get("jackpot") == "grand":
                errs.append("GRAND landed as a cell")
            locked_sum += c["value"]

    prev = None
    for e in events:
        t = e["type"]
        if t == "kaitenStart":
            if len(e["locks"]) < 6:
                errs.append(f"start with {len(e['locks'])} locks (< 6)")
            if e["respins"] != KAITEN_START_RESPINS or e["cells"] != KAITEN_CELLS:
                errs.append("start respins/cells wrong")
            cells(e)
            respins = e["respins"]
        elif t == "kaitenLock":
            if not e["locks"]:
                errs.append("empty kaitenLock")
            cells(e)
        elif t == "kaitenRespin":
            if e["left"] < 0:
                errs.append("negative respins left")
            if prev == "kaitenLock":
                if not e["reset"] or e["left"] != KAITEN_START_RESPINS:
                    errs.append("lock not followed by a reset respin to 3")
                respins = KAITEN_START_RESPINS
            else:
                if e["reset"]:
                    errs.append("reset:True without a preceding kaitenLock")
                if respins is not None and e["left"] != respins - 1:
                    errs.append(f"dry respin did not decrement: {respins}->{e['left']}")
                respins = e["left"]
        elif t == "kaitenCleaver":
            if e["mult"] not in (2, 3, 5, 10):
                errs.append(f"bad cleaver mult {e['mult']}")
            mult *= e["mult"]
            if e["totalMult"] != mult:
                errs.append("cleaver totalMult is not the running product")
        elif t == "kaitenEnd":
            expect_grand = len(used) >= KAITEN_CELLS
            if e["grand"] != expect_grand:
                errs.append("grand flag disagrees with fill")
            if e["filled"] != len(used):
                errs.append(f"filled {e['filled']} != locked cells {len(used)}")
            if e["totalMult"] != mult:
                errs.append("end totalMult != product of cleavers")
            want = KAITEN_GRAND if expect_grand else locked_sum * mult
            want = min(want, cap_cents)
            if e["totalWin"] != want:
                errs.append(f"§4 money rule broken: {e['totalWin']} != {want}")
        else:
            errs.append(f"foreign event in kaiten segment: {t}")
        prev = t

    if prev == "kaitenLock":
        errs.append("stream ended on a lock without its respin")
    end = events[-1]
    return errs, end.get("filled", 0), end.get("totalWin", 0), end.get("totalMult", 1), end.get("grand", False)


def probe(gs, mode, criteria, rounds, label):
    gs.betmode = mode.get_name()
    gs.criteria = criteria
    cap_cents = int(round(float(mode._wincap) * 100))

    awards, fills, grands, bad, money_fail = [], [], 0, 0, 0
    for i in range(rounds):
        gs.book = Probe()
        gs._running_total = 0
        gs.win_manager.reset_end_round_wins()
        chests = sorted(random.sample(range(KAITEN_CELLS), 6 if random.random() < 0.85 else 7))
        gs.run_kaiten(chests)

        errs, filled, total, mult, grand = check_stream(gs.book.events, cap_cents)
        # the money must ALSO have reached the win manager's freegame bucket
        booked = round(gs.win_manager.freegame_wins * 100)
        if booked != total:
            errs.append(f"win manager freegame bucket {booked} != kaitenEnd {total}")
            money_fail += 1
        if errs:
            bad += 1
            if bad <= 3:
                print(f"  round {i} FAIL: {errs[:4]}")
        awards.append(total / 100.0)
        fills.append(filled)
        grands += 1 if grand else 0

    awards.sort()
    hist = Counter((f // 4) * 4 for f in fills)
    print(f"\n=== {label} — {rounds} bonuses, mode '{gs.betmode}', criteria "
          f"'{criteria}', cap {cap_cents/100:.0f}x")
    print(f"  event/§2§3 + §4 money violations : {bad} rounds ({money_fail} money)")
    print(f"  mean award      : {statistics.mean(awards):9.2f}x")
    print(f"  median award    : {statistics.median(awards):9.2f}x")
    print(f"  max award       : {max(awards):9.2f}x")
    print(f"  p90 / p99       : {awards[int(.90*rounds)]:9.2f}x / {awards[int(.99*rounds)]:8.2f}x")
    print(f"  <5x             : {100*sum(1 for a in awards if a < 5)/rounds:5.1f}%")
    print(f"  >=100x          : {100*sum(1 for a in awards if a >= 100)/rounds:5.1f}%")
    print(f"  >=1000x         : {100*sum(1 for a in awards if a >= 1000)/rounds:5.2f}%")
    print(f"  GRAND (all 36)  : {100*grands/rounds:5.2f}%   ({grands} rounds)")
    print(f"  cells filled    : mean {statistics.mean(fills):.2f}, max {max(fills)}")
    for k in sorted(hist):
        print(f"      {k:2d}-{k+3:2d} : {100*hist[k]/rounds:5.1f}%")
    return bad


def main():
    rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
    random.seed(20260814)

    cfg = GameConfig()
    gs = GameState(cfg)
    mode = next((m for m in cfg.bet_modes if m.get_name() == "feature_kaiten"), None)
    if mode is None:
        mode = next(m for m in cfg.bet_modes if m.get_name() == "buy_bigdig")
        print(f"NOTE: feature_kaiten bet mode not defined yet (config agent's "
              f"scope) — probing against '{mode.get_name()}' cap instead.")

    crits = [d._criteria for d in mode.get_distributions()]
    main_crit = "kaiten" if "kaiten" in crits else crits[-1]
    bad = probe(gs, mode, main_crit, rounds, "MAIN kaiten bucket")
    if "wincap" in crits:
        # the forced-wincap bucket plays the same loop on a jade-heavy table; it
        # must reach the cap essentially always, or the sim resamples forever.
        bad += probe(gs, mode, "wincap", max(400, rounds // 5), "FORCED-WINCAP bucket")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
