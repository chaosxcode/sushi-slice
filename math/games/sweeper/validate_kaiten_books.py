#!/usr/bin/env python3
"""
INDEPENDENT VALIDATOR for the KAITEN LOCK bonus.

Written from games/sweeper/KAITEN-CONTRACT.md and the frontend's
hoardsweeper/src/books.ts ONLY. It deliberately does not import, read or mirror
the math implementation (game_config.py / gamestate.py / game_events.py): a
validator built from the thing it validates validates nothing.

It mirrors the rigour of hoardsweeper/tools/qa-kaiten-books.ts.

Usage
    env/bin/python3 games/sweeper/validate_kaiten_books.py [--mode NAME] [--file PATH]
    env/bin/python3 games/sweeper/validate_kaiten_books.py --self-test

Exits NON-ZERO on any rule failure, on a missing file, or on a self-test miss.
(verify_gates.py silently exited 0 on failure for months. Not here.)
"""

from __future__ import annotations

import argparse
import glob
import io
import json
import os
import statistics
import sys
from collections import Counter
from typing import Any, Callable, Dict, Iterable, Iterator, List, Optional, Tuple

# --------------------------------------------------------------------------
# CONTRACT TABLES — transcribed by hand from KAITEN-CONTRACT.md §3 and
# hoardsweeper/src/books.ts (KAITEN_PLATES / KAITEN_JACKPOTS). Do not import
# these from the math package; that is the whole point of this file.
# --------------------------------------------------------------------------

KAITEN_PLATES: List[Tuple[str, int]] = [
    ("plate_01", 40), ("plate_02", 60), ("plate_03", 100),
    ("plate_04", 200), ("plate_05", 300), ("plate_06", 500),
    ("plate_07", 1000), ("plate_08", 1500), ("plate_09", 2500),
    ("plate_10", 5000), ("plate_11", 10000),
]
PLATE_VALUE_BY_ART: Dict[str, int] = dict(KAITEN_PLATES)

# key -> (art, value, lands_as_a_cell)
KAITEN_JACKPOTS: Dict[str, Tuple[str, int, bool]] = {
    "mini":  ("jp_mini",    2000, True),
    "minor": ("jp_minor",   5000, True),
    "major": ("jp_major",  50000, True),
    # THE GRAND IS THE MAX WIN, 15,000x. A full 36-cell board averages only
    # ~114x from plates, so the plates cannot carry the top end. Must stay equal
    # to gamestate.KAITEN_GRAND and books.ts KAITEN_JACKPOTS.grand.
    "grand": ("jp_grand", 1500000, False),
}
GRAND_VALUE = KAITEN_JACKPOTS["grand"][1]

KAITEN_CELLS = 36
KAITEN_START_RESPINS = 3
KAITEN_TRIGGER = 6
CLEAVER_MULTS = {2, 3, 5, 10}

# maxWinX from books.ts MODES, converted to hundredths of bet.
MODE_CAP_X: Dict[str, int] = {
    "base_standard": 15000,
    "base_xl": 15000,
    "base_rally": 15000,
    "feature_deepscan": 500,
    "feature_bigdig": 15000,
    "feature_nightdig": 15000,
    "feature_kaiten": 15000,
}
DEFAULT_CAP_X = 15000

KAITEN_TYPES = {
    "kaitenStart", "kaitenLock", "kaitenRespin", "kaitenCleaver", "kaitenEnd",
}

# Every rule this validator enforces, id -> human description. The summary
# prints one PASS/FAIL line per rule so a silent skip is visible.
RULES: Dict[str, str] = {
    # structure (contract §2)
    "S1":  "exactly one kaitenStart per kaiten segment",
    "S2":  "exactly one kaitenEnd per kaiten segment",
    "S3":  "segment opens with kaitenStart and closes with kaitenEnd",
    "S4":  "book index values unbroken and ascending across the whole book",
    "S5":  "kaitenStart has >= 6 locks",
    "S6":  "kaitenStart respins == 3",
    "S7":  "kaitenStart cells == 36",
    "S8":  "every kaitenLock is non-empty",
    "S9":  "a kaitenLock is always followed by kaitenRespin{reset:True}",
    "S10": "a reset kaitenRespin leaves left == 3",
    "S11": "a dry kaitenRespin has reset False and decrements left by exactly 1",
    "S12": "left never negative",
    "S13": "no tile locked twice",
    "S14": "every locked tile in 0..35",
    "S15": "cleaver mult is one of 2/3/5/10",
    # values (contract §3)
    "V1":  "every non-jackpot value is on the plate ladder",
    "V2":  "every non-jackpot art is a plate art matching its value",
    "V3":  "jackpot key is only mini/minor/major",
    "V4":  "jackpot cell carries the exact contract value",
    "V5":  "jackpot cell carries the exact contract art",
    "V6":  "GRAND never appears as a landed cell",
    # money (contract §4)
    "M1":  "cleaver totalMult == running product, checked incrementally",
    "M2":  "kaitenEnd.totalMult agrees with the observed stream",
    "M3":  "kaitenEnd.filled agrees with the observed stream",
    "M4":  "kaitenEnd.grand == (filled == 36)",
    "M5":  "kaitenEnd.totalWin == GRAND if grand else sum(locked) * totalMult",
    "M6":  "book payoutMultiplier == every finalWin event",
    "M7":  "payoutMultiplier <= the mode's cap",
    "M8":  "setTotalWin is monotonically non-decreasing across the book",
    "M9":  "a natural trigger's payout accounts for BOTH base win and bonus",
    # book hygiene
    "B1":  "book has id, payoutMultiplier and a non-empty events list",
    "B2":  "book emits at least one finalWin event",
}


# --------------------------------------------------------------------------
# reading books: .jsonl, .jsonl.zst, .jsonl.gz
# --------------------------------------------------------------------------

def iter_books(path: str) -> Iterator[Dict[str, Any]]:
    """Stream books one at a time. Never loads the whole set into memory."""
    if path.endswith(".zst"):
        try:
            import zstandard  # type: ignore
        except ImportError:  # pragma: no cover
            sys.exit("FATAL: zstandard not installed; cannot read %s" % path)
        with open(path, "rb") as fh:
            with zstandard.ZstdDecompressor().stream_reader(fh) as reader:
                for line in io.TextIOWrapper(reader, encoding="utf-8"):
                    line = line.strip()
                    if line:
                        yield json.loads(line)
    elif path.endswith(".gz"):
        import gzip
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    yield json.loads(line)
    else:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    yield json.loads(line)


def find_books_file(game_dir: str, mode: str) -> Optional[str]:
    """books/books_MODE.jsonl* first, then publish_files/books_MODE.jsonl*."""
    patterns = [
        os.path.join(game_dir, "library", "books", "books_%s.jsonl*" % mode),
        os.path.join(game_dir, "library", "publish_files", "books_%s.jsonl*" % mode),
    ]
    for pat in patterns:
        hits = sorted(glob.glob(pat))
        if hits:
            # prefer plain jsonl over compressed when both exist
            hits.sort(key=lambda p: (p.endswith(".zst") or p.endswith(".gz")))
            return hits[0]
    return None


# --------------------------------------------------------------------------
# failure collection
# --------------------------------------------------------------------------

class Failures:
    def __init__(self, max_listed: int = 20) -> None:
        self.by_rule: Counter = Counter()
        self.listed: List[str] = []
        self.max_listed = max_listed

    def __call__(self, rule: str, book_id: Any, msg: str) -> None:
        self.by_rule[rule] += 1
        if len(self.listed) < self.max_listed:
            self.listed.append("book %s  [%s] %s" % (book_id, rule, msg))

    @property
    def total(self) -> int:
        return sum(self.by_rule.values())


class Stats:
    def __init__(self) -> None:
        self.wins_x: List[float] = []
        self.grands = 0
        self.jackpot_hits: Counter = Counter()
        self.filled_hist: Counter = Counter()
        self.cleavers: Counter = Counter()
        self.cleaver_events = 0
        self.segments = 0
        self.natural = 0
        self.books = 0
        self.end_mults: List[int] = []


# --------------------------------------------------------------------------
# the checks
# --------------------------------------------------------------------------

def check_cell(cell: Any, book_id: Any, where: str, fail: Failures,
               occupied: set, stats: Stats) -> int:
    """Validate one KaitenCell, mark its tile, return its value contribution."""
    if not isinstance(cell, dict):
        fail("S14", book_id, "%s: lock is not an object: %r" % (where, cell))
        return 0

    tile = cell.get("tile")
    value = cell.get("value")
    art = cell.get("art")
    jp = cell.get("jackpot")

    if not isinstance(tile, int) or tile < 0 or tile >= KAITEN_CELLS:
        fail("S14", book_id, "%s: tile %r outside 0..%d" % (where, tile, KAITEN_CELLS - 1))
    elif tile in occupied:
        fail("S13", book_id, "%s: tile %d locked twice" % (where, tile))
    else:
        occupied.add(tile)

    if not isinstance(value, int):
        fail("V1", book_id, "%s: value %r is not an int" % (where, value))
        return 0

    if jp is None:
        # a price plate: value on the ladder AND art matching that value
        if value not in PLATE_VALUE_BY_ART.values():
            fail("V1", book_id, "%s: plate value %d is not on the ladder" % (where, value))
        expected = PLATE_VALUE_BY_ART.get(art)
        if expected is None:
            fail("V2", book_id, "%s: art %r is not a plate art" % (where, art))
        elif expected != value:
            fail("V2", book_id, "%s: art %s is worth %d, cell says %d"
                 % (where, art, expected, value))
    else:
        if jp == "grand":
            fail("V6", book_id, "%s: GRAND landed as a cell (tile %r)" % (where, tile))
        if jp not in ("mini", "minor", "major"):
            fail("V3", book_id, "%s: jackpot key %r is not mini/minor/major" % (where, jp))
        else:
            j_art, j_val, lands = KAITEN_JACKPOTS[jp]
            if not lands:
                fail("V6", book_id, "%s: jackpot %s must never land" % (where, jp))
            if value != j_val:
                fail("V4", book_id, "%s: %s paid %d, contract says %d"
                     % (where, jp, value, j_val))
            if art != j_art:
                fail("V5", book_id, "%s: %s wears art %r, contract says %s"
                     % (where, jp, art, j_art))
            stats.jackpot_hits[jp] += 1

    return value if isinstance(value, int) else 0


def check_locks(locks: Any, book_id: Any, where: str, fail: Failures,
                occupied: set, stats: Stats) -> int:
    if not isinstance(locks, list):
        fail("S8", book_id, "%s: locks is not a list" % where)
        return 0
    return sum(check_cell(c, book_id, where, fail, occupied, stats) for c in locks)


def check_kaiten_segment(events: List[Dict[str, Any]], book_id: Any,
                         fail: Failures, stats: Stats, mode: str) -> Optional[int]:
    """Check the kaiten segment. Returns the segment's totalWin, or None if
    there is no kaiten segment in this book."""
    idxs = [i for i, e in enumerate(events) if e.get("type") in KAITEN_TYPES]
    if not idxs:
        return None

    stats.segments += 1
    seg = [events[i] for i in idxs]
    start_at = idxs[0]

    starts = [e for e in seg if e["type"] == "kaitenStart"]
    ends = [e for e in seg if e["type"] == "kaitenEnd"]
    if len(starts) != 1:
        fail("S1", book_id, "%d kaitenStart events (want exactly 1)" % len(starts))
    if len(ends) != 1:
        fail("S2", book_id, "%d kaitenEnd events (want exactly 1)" % len(ends))
    if seg[0]["type"] != "kaitenStart":
        fail("S3", book_id, "segment opens with %s, not kaitenStart" % seg[0]["type"])
    if seg[-1]["type"] != "kaitenEnd":
        fail("S3", book_id, "segment closes with %s, not kaitenEnd" % seg[-1]["type"])
    if not starts or not ends:
        return None

    s = starts[0]
    locks0 = s.get("locks")
    if not isinstance(locks0, list) or len(locks0) < KAITEN_TRIGGER:
        n = len(locks0) if isinstance(locks0, list) else "?"
        fail("S5", book_id, "kaitenStart has %s locks (want >= %d)" % (n, KAITEN_TRIGGER))
    if s.get("respins") != KAITEN_START_RESPINS:
        fail("S6", book_id, "kaitenStart respins=%r (want %d)"
             % (s.get("respins"), KAITEN_START_RESPINS))
    if s.get("cells") != KAITEN_CELLS:
        fail("S7", book_id, "kaitenStart cells=%r (want %d)" % (s.get("cells"), KAITEN_CELLS))

    occupied: set = set()
    total = check_locks(locks0, book_id, "kaitenStart", fail, occupied, stats)
    mult = 1
    respins = KAITEN_START_RESPINS
    prev_type: Optional[str] = "kaitenStart"

    for e in seg[1:]:
        t = e["type"]
        if t == "kaitenLock":
            locks = e.get("locks")
            if not isinstance(locks, list) or not locks:
                fail("S8", book_id, "an empty kaitenLock event")
            total += check_locks(locks, book_id, "kaitenLock", fail, occupied, stats)

        elif t == "kaitenRespin":
            left = e.get("left")
            reset = e.get("reset")
            if prev_type == "kaitenLock" and reset is not True:
                fail("S9", book_id, "kaitenLock followed by kaitenRespin{reset:%r}" % reset)
            if reset:
                if left != KAITEN_START_RESPINS:
                    fail("S10", book_id, "a reset left %r respins (want %d)"
                         % (left, KAITEN_START_RESPINS))
                respins = KAITEN_START_RESPINS
            else:
                respins -= 1
                if left != respins:
                    fail("S11", book_id, "respins say %r, expected %d" % (left, respins))
            if isinstance(left, int) and left < 0:
                fail("S12", book_id, "respins went negative (left=%d)" % left)

        elif t == "kaitenCleaver":
            m = e.get("mult")
            if m not in CLEAVER_MULTS:
                fail("S15", book_id, "cleaver x%r is off-table" % m)
            else:
                mult *= m
                stats.cleavers[m] += 1
                stats.cleaver_events += 1
            if e.get("totalMult") != mult:
                fail("M1", book_id, "cleaver totalMult=%r, expected %d"
                     % (e.get("totalMult"), mult))

        if t == "kaitenLock":
            prev_type = "kaitenLock"
        else:
            prev_type = t

    # S9 again: a kaitenLock must never be the last thing in the segment
    # before kaitenEnd without its reset respin.
    if len(seg) >= 2 and seg[-2]["type"] == "kaitenLock":
        fail("S9", book_id, "kaitenLock is not followed by a kaitenRespin{reset:True}")

    end = ends[0]
    filled = len(occupied)
    if end.get("filled") != filled:
        fail("M3", book_id, "kaitenEnd.filled=%r but %d tiles locked"
             % (end.get("filled"), filled))
    if end.get("totalMult") != mult:
        fail("M2", book_id, "kaitenEnd.totalMult=%r, expected %d"
             % (end.get("totalMult"), mult))
    grand = filled >= KAITEN_CELLS
    if bool(end.get("grand")) != grand:
        fail("M4", book_id, "kaitenEnd.grand=%r with %d/%d filled"
             % (end.get("grand"), filled, KAITEN_CELLS))

    # THE MONEY RULE, WITH THE CEILING APPLIED.
    # The award is sum(locked) * cleavers, or the GRAND on a full board — but it
    # is then CLAMPED to the mode's win cap, because a book can never pay more
    # than the cap and the animated total must not promise more than is paid.
    # Checking the unclamped figure flagged 49 legitimately-capped monster rounds
    # (e.g. 485,000 x24 = 116,400x against a 15,000x ceiling) as violations.
    cap_cents = MODE_CAP_X.get(mode, DEFAULT_CAP_X) * 100
    want = min(GRAND_VALUE if grand else total * mult, cap_cents)
    if end.get("totalWin") != want:
        fail("M5", book_id, "kaitenEnd pays %r, the plates say %d (sum=%d mult=%d grand=%s cap=%d)"
             % (end.get("totalWin"), want, total, mult, grand, cap_cents))

    stats.filled_hist[filled] += 1
    stats.end_mults.append(mult)
    if grand:
        stats.grands += 1

    return end.get("totalWin") if isinstance(end.get("totalWin"), int) else want, start_at  # type: ignore[return-value]


def check_book(book: Dict[str, Any], mode: str, fail: Failures, stats: Stats) -> None:
    book_id = book.get("id", "?")
    events = book.get("events")
    payout = book.get("payoutMultiplier")

    if not isinstance(events, list) or not events:
        fail("B1", book_id, "no events list")
        return
    if not isinstance(payout, int):
        fail("B1", book_id, "payoutMultiplier=%r is not an int" % payout)
        return

    stats.books += 1

    # S4: indices unbroken and ascending across the WHOLE book.
    for i, e in enumerate(events):
        idx = e.get("index")
        if idx is None:
            continue
        if idx != i:
            fail("S4", book_id, "event %d (%s) carries index %r" % (i, e.get("type"), idx))
            break

    # M6/B2: finalWin
    finals = [e for e in events if e.get("type") == "finalWin"]
    if not finals:
        fail("B2", book_id, "no finalWin event")
    for f in finals:
        if f.get("amount") != payout:
            fail("M6", book_id, "finalWin %r != payoutMultiplier %d" % (f.get("amount"), payout))

    # M7: cap
    cap = MODE_CAP_X.get(mode, DEFAULT_CAP_X) * 100
    if payout > cap:
        fail("M7", book_id, "payout %d exceeds the %s cap %d" % (payout, mode, cap))

    # M8: setTotalWin non-decreasing
    last = -1
    for e in events:
        if e.get("type") == "setTotalWin":
            a = e.get("amount")
            if not isinstance(a, int):
                fail("M8", book_id, "setTotalWin amount=%r is not an int" % a)
                continue
            if a < last:
                fail("M8", book_id, "setTotalWin went backwards (%d -> %d)" % (last, a))
            last = a

    result = check_kaiten_segment(events, book_id, fail, stats, mode)
    if result is None:
        return
    bonus_win, start_at = result

    stats.wins_x.append(payout / 100.0)

    # M9: a NATURAL trigger (bonus not at the very start of the book) must have
    # a payout that accounts for BOTH the base win and the bonus. The base win
    # is whatever the round paid before the bonus opened; taking the largest
    # setTotalWin emitted before kaitenStart is the observable lower bound.
    if start_at > 1:
        stats.natural += 1
        base_before = 0
        for e in events[:start_at]:
            if e.get("type") == "setTotalWin" and isinstance(e.get("amount"), int):
                base_before = max(base_before, e["amount"])
        if payout < cap and isinstance(bonus_win, int):
            expected = base_before + bonus_win
            if payout != expected:
                fail("M9", book_id,
                     "natural trigger: payout %d != base %d + bonus %d = %d"
                     % (payout, base_before, bonus_win, expected))


# --------------------------------------------------------------------------
# reporting
# --------------------------------------------------------------------------

def report(mode: str, path: str, fail: Failures, stats: Stats) -> int:
    print("\n" + "=" * 72)
    print("KAITEN VALIDATOR   mode=%s" % mode)
    print("file: %s" % path)
    print("=" * 72)
    print("books read           %d" % stats.books)
    print("kaiten segments      %d" % stats.segments)

    if stats.segments == 0:
        print("\nno kaiten segments found in this file — kaiten rules not exercised.")

    print("\nPER-RULE RESULT")
    for rid, desc in RULES.items():
        n = fail.by_rule.get(rid, 0)
        status = "FAIL" if n else "PASS"
        suffix = "  (%d violations)" % n if n else ""
        print("  [%s] %-4s %s%s" % (status, rid, desc, suffix))

    if fail.listed:
        print("\nFIRST %d OFFENDING BOOKS" % len(fail.listed))
        for line in fail.listed:
            print("  " + line)
        if fail.total > len(fail.listed):
            print("  ... and %d more" % (fail.total - len(fail.listed)))

    if stats.segments:
        print("\nSTATISTICS (kaiten books only)")
        w = sorted(stats.wins_x)
        print("  win x       mean %.2f   median %.2f   max %.2f"
              % (statistics.fmean(w), statistics.median(w), max(w)))
        print("  %%Grand      %.4f%%  (%d)"
              % (100.0 * stats.grands / stats.segments, stats.grands))
        for jp in ("mini", "minor", "major"):
            n = stats.jackpot_hits.get(jp, 0)
            print("  %%%-9s %.4f%% of segments  (%d landed)"
                  % (jp, 100.0 * n / stats.segments, n))
        print("  cleavers    %.3f per segment  %s"
              % (stats.cleaver_events / stats.segments,
                 dict(sorted(stats.cleavers.items()))))
        if stats.end_mults:
            print("  totalMult   mean %.2f   max %d"
                  % (statistics.fmean(stats.end_mults), max(stats.end_mults)))
        print("  cells filled histogram:")
        for k in sorted(stats.filled_hist):
            n = stats.filled_hist[k]
            bar = "#" * min(40, max(1, round(40.0 * n / stats.segments)))
            print("    %2d cells  %6d  %5.2f%%  %s"
                  % (k, n, 100.0 * n / stats.segments, bar))
        if stats.books:
            print("  natural triggers  %d  (%.4f%% of books"
                  % (stats.natural, 100.0 * stats.natural / stats.books)
                  + (", 1 in %.0f)" % (stats.books / stats.natural) if stats.natural else ")"))

    print("\n" + "-" * 72)
    if fail.total:
        print("RESULT: FAIL — %d violations across %d rules"
              % (fail.total, len(fail.by_rule)))
        return 1
    print("RESULT: PASS — %d books, %d kaiten segments, 0 violations"
          % (stats.books, stats.segments))
    return 0


# --------------------------------------------------------------------------
# self-test: synthetic books, valid and deliberately broken
# --------------------------------------------------------------------------

def _cell(tile: int, art: str = "plate_01", value: Optional[int] = None,
          jackpot: Optional[str] = None) -> Dict[str, Any]:
    c: Dict[str, Any] = {"tile": tile, "art": art,
                         "value": PLATE_VALUE_BY_ART.get(art, 40) if value is None else value}
    if jackpot is not None:
        c["jackpot"] = jackpot
    return c


def _good_book(book_id: int = 0, cells: Optional[List[Dict[str, Any]]] = None,
               extra: Optional[List[Dict[str, Any]]] = None,
               cleaver: Optional[int] = None) -> Dict[str, Any]:
    """A minimal, contract-clean bought kaiten book."""
    locks0 = cells if cells is not None else [_cell(t) for t in range(6)]
    total = sum(c["value"] for c in locks0)
    lock2 = [_cell(10, "plate_03")]
    total += lock2[0]["value"]
    mult = 1
    ev: List[Dict[str, Any]] = [
        {"type": "reveal", "mode": "feature_kaiten"},
        {"type": "kaitenStart", "locks": locks0, "respins": 3, "cells": 36},
        {"type": "kaitenLock", "locks": lock2},
        {"type": "kaitenRespin", "left": 3, "reset": True},
    ]
    if cleaver:
        mult *= cleaver
        ev.append({"type": "kaitenCleaver", "mult": cleaver, "totalMult": mult})
    ev += [
        {"type": "kaitenRespin", "left": 2, "reset": False},
        {"type": "kaitenRespin", "left": 1, "reset": False},
        {"type": "kaitenRespin", "left": 0, "reset": False},
    ]
    if extra:
        ev += extra
    win = total * mult
    ev += [
        {"type": "kaitenEnd", "totalWin": win, "grand": False,
         "filled": len(locks0) + len(lock2), "totalMult": mult},
        {"type": "setTotalWin", "amount": win},
        {"type": "finalWin", "amount": win},
    ]
    for i, e in enumerate(ev):
        e["index"] = i
    return {"id": book_id, "payoutMultiplier": win, "events": ev, "criteria": "kaiten"}


def _grand_book(book_id: int = 0) -> Dict[str, Any]:
    locks0 = [_cell(t) for t in range(6)]
    rest = [_cell(t, "plate_02") for t in range(6, 36)]
    ev: List[Dict[str, Any]] = [
        {"type": "reveal", "mode": "feature_kaiten"},
        {"type": "kaitenStart", "locks": locks0, "respins": 3, "cells": 36},
        {"type": "kaitenLock", "locks": rest},
        {"type": "kaitenRespin", "left": 3, "reset": True},
        {"type": "kaitenEnd", "totalWin": GRAND_VALUE, "grand": True,
         "filled": 36, "totalMult": 1},
        {"type": "setTotalWin", "amount": GRAND_VALUE},
        {"type": "finalWin", "amount": GRAND_VALUE},
    ]
    for i, e in enumerate(ev):
        e["index"] = i
    # the GRAND is exactly the 15000x cap
    return {"id": book_id, "payoutMultiplier": GRAND_VALUE, "events": ev, "criteria": "kaiten"}


def _natural_book(book_id: int = 0, base: int = 250, break_it: bool = False) -> Dict[str, Any]:
    locks0 = [_cell(t) for t in range(6)]
    total = sum(c["value"] for c in locks0)
    ev: List[Dict[str, Any]] = [
        {"type": "reveal", "mode": "base_standard"},
        {"type": "sweepSegment", "tiles": [0]},
        {"type": "winInfo", "totalWin": base},
        {"type": "setTotalWin", "amount": base},
        {"type": "kaitenStart", "locks": locks0, "respins": 3, "cells": 36},
        {"type": "kaitenRespin", "left": 2, "reset": False},
        {"type": "kaitenRespin", "left": 1, "reset": False},
        {"type": "kaitenRespin", "left": 0, "reset": False},
        {"type": "kaitenEnd", "totalWin": total, "grand": False,
         "filled": 6, "totalMult": 1},
    ]
    payout = total if break_it else base + total
    # when breaking it, keep setTotalWin monotone so ONLY M9 fires
    ev += [{"type": "setTotalWin", "amount": max(payout, base)},
           {"type": "finalWin", "amount": payout}]
    for i, e in enumerate(ev):
        e["index"] = i
    return {"id": book_id, "payoutMultiplier": payout, "events": ev, "criteria": "kaiten"}


def _mutate(fn: Callable[[Dict[str, Any]], None],
            reindex: bool = True) -> Dict[str, Any]:
    """Apply one fault. By default re-number indices afterwards so a structural
    insert/remove does not ALSO trip S4 — each case must plant exactly one fault."""
    b = _good_book()
    fn(b)
    if reindex:
        for i, e in enumerate(b["events"]):
            e["index"] = i
    return b


def _ev(book: Dict[str, Any], typ: str) -> Dict[str, Any]:
    return next(e for e in book["events"] if e["type"] == typ)


def build_self_test_cases() -> List[Tuple[str, str, Dict[str, Any]]]:
    """(label, expected_rule_id or '' for a clean book, book)."""
    cases: List[Tuple[str, str, Dict[str, Any]]] = [
        ("clean bought book", "", _good_book()),
        ("clean book with a cleaver", "", _good_book(cleaver=5)),
        ("clean GRAND book", "", _grand_book()),
        ("clean natural trigger", "", _natural_book()),
        ("clean book with jackpot cells", "", _good_book(
            cells=[_cell(0, "jp_mini", 2000, "mini"), _cell(1, "jp_minor", 5000, "minor"),
                   _cell(2, "jp_major", 50000, "major"), _cell(3), _cell(4), _cell(5)])),
    ]

    def add(label: str, rule: str, fn: Callable[[Dict[str, Any]], None],
            reindex: bool = True) -> None:
        cases.append((label, rule, _mutate(fn, reindex)))

    # --- structure
    add("two kaitenStart events", "S1",
        lambda b: b["events"].insert(2, dict(_ev(b, "kaitenStart"), index=2)))
    add("two kaitenEnd events", "S2",
        lambda b: b["events"].append(dict(_ev(b, "kaitenEnd"))))
    add("segment does not open with kaitenStart", "S3",
        lambda b: b["events"].insert(1, {"index": 1, "type": "kaitenRespin",
                                         "left": 3, "reset": True}))
    add("index broken", "S4", lambda b: b["events"][3].__setitem__("index", 99),
        reindex=False)
    add("index descending", "S4",
        lambda b: (b["events"][2].__setitem__("index", 3),
                   b["events"][3].__setitem__("index", 2)), reindex=False)
    add("only 5 starting locks", "S5",
        lambda b: _ev(b, "kaitenStart")["locks"].pop())
    add("respins != 3", "S6", lambda b: _ev(b, "kaitenStart").__setitem__("respins", 5))
    add("cells != 36", "S7", lambda b: _ev(b, "kaitenStart").__setitem__("cells", 25))
    add("empty kaitenLock", "S8", lambda b: _ev(b, "kaitenLock").__setitem__("locks", []))
    add("lock not followed by reset respin", "S9",
        lambda b: _ev(b, "kaitenRespin").__setitem__("reset", False))
    add("reset respin left != 3", "S10",
        lambda b: _ev(b, "kaitenRespin").__setitem__("left", 2))
    add("dry respin does not decrement", "S11",
        lambda b: b["events"][5].__setitem__("left", 2))
    add("respins go negative", "S12",
        lambda b: b["events"].insert(7, {"index": 7, "type": "kaitenRespin",
                                         "left": -1, "reset": False}))
    add("tile locked twice", "S13",
        lambda b: _ev(b, "kaitenLock")["locks"][0].__setitem__("tile", 0))
    add("tile out of range", "S14",
        lambda b: _ev(b, "kaitenLock")["locks"][0].__setitem__("tile", 36))
    add("off-table cleaver", "S15", lambda b: b["events"].insert(
        4, {"index": 4, "type": "kaitenCleaver", "mult": 7, "totalMult": 7}))

    # --- values
    add("plate value off the ladder", "V1",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update({"value": 77}))
    add("value worn as the wrong art", "V2",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update({"art": "plate_05"}))
    add("unknown jackpot key", "V3",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update(
            {"jackpot": "supermega", "art": "jp_mini", "value": 2000}))
    add("jackpot with wrong value", "V4",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update(
            {"jackpot": "mini", "art": "jp_mini", "value": 1234}))
    add("jackpot with wrong art", "V5",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update(
            {"jackpot": "mini", "art": "plate_01", "value": 2000}))
    add("GRAND landed as a cell", "V6",
        lambda b: _ev(b, "kaitenStart")["locks"][0].update(
            {"jackpot": "grand", "art": "jp_grand", "value": GRAND_VALUE}))

    # --- money
    add("cleaver totalMult wrong", "M1", lambda b: b["events"].insert(
        4, {"index": 4, "type": "kaitenCleaver", "mult": 2, "totalMult": 3}))
    add("end totalMult disagrees", "M2",
        lambda b: _ev(b, "kaitenEnd").__setitem__("totalMult", 4))
    add("end filled disagrees", "M3",
        lambda b: _ev(b, "kaitenEnd").__setitem__("filled", 30))
    add("grand true without 36 filled", "M4",
        lambda b: _ev(b, "kaitenEnd").__setitem__("grand", True))
    add("totalWin != sum * mult", "M5",
        lambda b: _ev(b, "kaitenEnd").__setitem__("totalWin", 999999))
    add("finalWin != payoutMultiplier", "M6",
        lambda b: _ev(b, "finalWin").__setitem__("amount", 12345))
    add("payout over the mode cap", "M7", lambda b: (
        b.__setitem__("payoutMultiplier", 15000 * 100 + 1),
        _ev(b, "finalWin").__setitem__("amount", 15000 * 100 + 1)))
    add("setTotalWin goes backwards", "M8",
        lambda b: b["events"].insert(1, {"index": 1, "type": "setTotalWin",
                                         "amount": 10 ** 9}))
    add("no finalWin event", "B2",
        lambda b: b["events"].remove(_ev(b, "finalWin")))

    cases.append(("natural trigger drops the base win", "M9", _natural_book(break_it=True)))
    return cases


def self_test() -> int:
    cases = build_self_test_cases()
    print("SELF-TEST — %d synthetic books (%d clean, %d with a planted fault)"
          % (len(cases), sum(1 for c in cases if not c[1]),
             sum(1 for c in cases if c[1])))
    print("-" * 72)
    misses = 0
    for label, rule, book in cases:
        fail = Failures(max_listed=5)
        stats = Stats()
        check_book(book, "feature_kaiten" if book["events"][0].get("mode") != "base_standard"
                   else "base_standard", fail, stats)
        if rule == "":
            if fail.total:
                misses += 1
                print("  MISS  %-42s expected clean, got %s"
                      % (label, dict(fail.by_rule)))
                for line in fail.listed:
                    print("          " + line)
            else:
                print("  ok    %-42s clean as expected" % label)
        else:
            if fail.by_rule.get(rule, 0):
                hit = next(l for l in fail.listed if "[%s]" % rule in l)
                other = {k: v for k, v in fail.by_rule.items() if k != rule}
                print("  ok    %-42s caught by %s: %s%s"
                      % (label, rule, hit.split("] ", 1)[1],
                         ("   (+collateral %s)" % other) if other else ""))
            else:
                misses += 1
                print("  MISS  %-42s expected %s, got %s"
                      % (label, rule, dict(fail.by_rule) or "nothing"))
    print("-" * 72)
    if misses:
        print("SELF-TEST FAIL — %d of %d cases missed" % (misses, len(cases)))
        return 1
    print("SELF-TEST PASS — every planted fault caught, every clean book passed")
    return 0


# --------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description="Validate KAITEN LOCK books against the contract.")
    ap.add_argument("--mode", default="feature_kaiten", help="mode name (default feature_kaiten)")
    ap.add_argument("--file", default=None, help="explicit books file (.jsonl, .jsonl.zst, .jsonl.gz)")
    ap.add_argument("--self-test", action="store_true", help="run the synthetic fault-injection suite")
    ap.add_argument("--max-listed", type=int, default=20)
    args = ap.parse_args()

    if args.self_test:
        return self_test()

    game_dir = os.path.dirname(os.path.abspath(__file__))
    path = args.file or find_books_file(game_dir, args.mode)
    if not path:
        print("FATAL: no books file for mode '%s' under %s/library/{books,publish_files}"
              % (args.mode, game_dir), file=sys.stderr)
        return 2
    if not os.path.exists(path):
        print("FATAL: no such file: %s" % path, file=sys.stderr)
        return 2

    fail = Failures(max_listed=args.max_listed)
    stats = Stats()
    try:
        for book in iter_books(path):
            check_book(book, args.mode, fail, stats)
    except (OSError, ValueError) as exc:
        print("FATAL: could not read %s: %s" % (path, exc), file=sys.stderr)
        return 2

    if stats.books == 0:
        print("FATAL: %s contained no books" % path, file=sys.stderr)
        return 2

    return report(args.mode, path, fail, stats)


if __name__ == "__main__":
    sys.exit(main())
