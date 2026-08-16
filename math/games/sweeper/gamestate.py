import random
from game_override import GameStateOverride
from src.calculations.scatter import Scatter
from src.calculations.statistics import get_random_outcome
import game_events as ev


STRATUM_STRIPS = ["TOP", "GEO", "HRD"]  # depth 0/1/2 refill strips
# per-tile tag chance by stratum. Base is sparse so most spins keep meter x1 and
# junk wins stay tiny; the bonus is where the meter builds into big multipliers.
BASE_TAG_DENSITY = [0.010, 0.020, 0.035]
BONUS_TAG_DENSITY = [0.06, 0.10, 0.16]
SCATTER_PAY = {3: 200, 4: 500, 5: 1000}  # chest pay in cents (design doc §3.2)

# ---- KAITEN LOCK tables (KAITEN-CONTRACT.md §3; mirrors books.ts) -----------
KAITEN_CELLS = 36
KAITEN_START_RESPINS = 3
KAITEN_TRIGGER = 6

KAITEN_PLATES = [
    ("plate_01", 40), ("plate_02", 60), ("plate_03", 100),
    ("plate_04", 200), ("plate_05", 300), ("plate_06", 500),
    ("plate_07", 1000), ("plate_08", 1500), ("plate_09", 2500),
    ("plate_10", 5000), ("plate_11", 10000),
]
# Steep on purpose (contract §7): cheap plates common, the 100x jade rare.
KAITEN_PLATE_WEIGHTS = [3000, 2000, 1400, 900, 520, 260, 120, 55, 22, 7, 2]
# Jade-heavy table used ONLY by the forced-wincap bucket, so a 15000x round is
# reachable in a handful of samples instead of never (see run_kaiten).
KAITEN_WCAP_PLATE_WEIGHTS = [1, 1, 2, 4, 8, 20, 60, 120, 300, 700, 1500]

KAITEN_JACKPOTS = {
    "mini": ("jp_mini", 2000),
    "minor": ("jp_minor", 5000),
    "major": ("jp_major", 50000),
}
# THE GRAND IS THE MAX WIN. A completely full 36-cell board averages only ~114x
# from plates alone, so the plates cannot carry the top end — the Grand is it.
# Owner's call is "sky is the limit" / high-extreme volatility, so filling all 36
# pays the game's ceiling (15,000x = 1,500,000 book units) rather than the design
# doc's original 5,000x placeholder. Must stay equal to config.wincap * 100 and
# to KAITEN_JACKPOTS.grand in hoardsweeper/src/books.ts. See KAITEN-CONTRACT.md §3.
KAITEN_GRAND = 1500000                     # fill-all-36 only, never a landed cell
KAITEN_JP_CHANCE = 0.012                   # chance a lock is a jackpot plate
KAITEN_JP_WEIGHTS = {"mini": 78, "minor": 20, "major": 2}

# Lock rate scales with the EMPTY fraction. It must fall as the board fills or
# the bonus never ends: respins reset on every lock, so a flat rate only stops on
# a run of bad luck (see the note in kaiten.ts mockKaitenEvents — a flat rate
# filled all 36 and paid the Grand in ~10% of rounds).
# Tuned on 40k probe rounds: mean ~111x, median ~39x, p99 ~1244x, GRAND 0.2% of
# bonuses — a HIGH/EXTREME shape that brackets a 100x buy from both sides so the
# optimizer has books above and below its target (STATUS.md session 4's failure).
KAITEN_LOCK_BASE = 0.84
KAITEN_LOCK_EXPONENT = 0.60                # < 1 softens the fall so 36 stays reachable
KAITEN_DOUBLE_LOCK = 0.12                  # a lock occasionally brings two plates
KAITEN_CLEAVER_CHANCE = 0.055              # rolled only on a would-be dry respin
KAITEN_CLEAVER_WEIGHTS = {2: 62, 3: 26, 5: 10, 10: 2}
KAITEN_CLEAVER_MAX = 20                    # stop stacking past this product


class GameState(GameStateOverride):
    """SWEEPER — 6x6 scatter-pays with a summed Signal-Meter multiplier and a
    strata dig-deeper cascade. Bonus = The Big Dig (persistent-field sweeps)."""

    # ---- helpers ------------------------------------------------------------

    def _weighted_pick(self, wdict):
        items = list(wdict.items())
        total = sum(w for _, w in items)
        r = random.random() * total
        acc = 0.0
        for v, w in items:
            acc += w
            if r <= acc:
                return v
        return items[-1][0]

    def _tag_bands(self):
        conds = self.get_current_distribution_conditions()
        return conds.get("mult_values", {}).get(self.gametype, {})

    def _pick_strip(self, stratum):
        """Strip to refill from: honour the distribution's reel_weights (so the
        wincap bucket's rich strip reaches the bonus), else the stratum strip."""
        rw = self.get_current_distribution_conditions().get("reel_weights", {}).get(self.gametype, {})
        if rw:
            return self._weighted_pick(rw)
        return STRATUM_STRIPS[min(stratum, 2)]

    def _roll_tags(self, tiles, stratum):
        """Surface Hot-Signal tags on revealed tiles; sum into the meter. Night
        Dig doubles tag values (design doc §4.6)."""
        bands = self._tag_bands()
        if not bands:
            return []
        table = BONUS_TAG_DENSITY if self.gametype == self.config.freegame_type else BASE_TAG_DENSITY
        density = table[min(stratum, 2)]
        drops = []
        for t in tiles:
            if random.random() < density:
                val = int(self._weighted_pick(bands))
                if getattr(self, "night_dig", False):
                    val *= 2
                drops.append({"tile": t, "value": val, "band": ev.band_of(val)})
        if drops:
            self.meter = max(1, int(round(self.meter + sum(d["value"] for d in drops))))
            self.peak_meter = max(self.peak_meter, self.meter)
        return drops

    def _tiles_all(self):
        return list(range(self.config.num_reels * len(self.board[0])))

    def _dig_deeper(self, depth):
        """Clear exploded tiles, refill in place from the next stratum's strip."""
        strip = self.config.reels[self._pick_strip(depth)]
        cleared, incoming = [], []
        for reel in range(self.config.num_reels):
            for row in range(len(self.board[reel])):
                if getattr(self.board[reel][row], "explode", False):
                    tile = ev.tile_of(reel, row)
                    cleared.append(tile)
                    name = strip[random.randrange(len(strip))][reel]
                    self.board[reel][row] = self.create_symbol(name)
                    incoming.append({"tile": tile, "symbol": name, "stratum": min(depth, 2)})
        cleared.sort()
        incoming.sort(key=lambda x: x["tile"])
        return cleared, incoming

    def _draw_field_from(self, strip_key):
        """Redraw the whole board from a strip, biasing a fraction of tiles toward
        the bonus's dominant high symbol (concentration) so 8+ clusters form and
        the meter has something big to multiply. Concentration+dominant are rolled
        once per bonus (run_freespin) → per-bonus win-magnitude spread."""
        strip = self.config.reels[strip_key]
        pos = random.randrange(len(strip))
        conc = getattr(self, "_bonus_conc", 0.0)
        dom = getattr(self, "_bonus_dom", "H3")
        for reel in range(self.config.num_reels):
            for row in range(len(self.board[reel])):
                if conc and random.random() < conc:
                    name = dom
                else:
                    name = strip[(pos + row) % len(strip)][reel]
                self.board[reel][row] = self.create_symbol(name)

    def _record_top_find(self):
        for w in self.win_data.get("wins", []):
            amt = int(round(w["win"] * 100))
            if amt > self.top_find["amount"]:
                self.top_find = {"symbol": w["symbol"], "amount": amt}

    def _evaluate_and_dig(self, start_depth, chest_tiles):
        """Evaluate current field, then dig-deeper tumble until quiet/capped.
        Meter-multiplies every evaluation. Returns cumulative-cents added."""
        depth = start_depth
        added = 0
        self.global_multiplier = self.meter
        self.get_scatterpays_update_wins()
        while self.win_data.get("totalWin", 0) > 0 and not self.wincap_triggered:
            eval_win = self.win_data["totalWin"]
            added += int(round(eval_win * 100))
            ev.win_info_event(self, self.win_data, self.meter)
            ev.set_win_event(self, int(round(eval_win * 100)), eval_win)
            self._record_top_find()
            self._running_total += int(round(eval_win * 100))
            ev.set_total_event(self, self._running_total)

            cleared, incoming = self._dig_deeper(depth)
            depth = min(depth + 1, 2)
            self.deepest_stratum = max(self.deepest_stratum, depth)
            new_tags = self._roll_tags([c["tile"] for c in incoming], depth)
            if new_tags:
                ev.update_signal_meter_event(self, self.meter, sum(t["value"] for t in new_tags))
            ev.update_grid_event(self, cleared, [], incoming,
                                 [depth] * len(self._tiles_all()), depth)

            self.global_multiplier = self.meter
            self.get_scatterpays_update_wins()
        return added

    # ---- base spin ----------------------------------------------------------

    def run_spin(self, sim: int, simulation_seed=None):
        self.reset_seed(sim)
        self.repeat = True
        while self.repeat:
            self.reset_book()
            self.meter = 1
            self.peak_meter = 1
            self.deepest_stratum = 0
            self.top_find = {"symbol": "L4", "amount": 0}
            self._running_total = 0
            self.night_dig = self.betmode == "feature_nightdig"
            self._deepscan = self.betmode == "feature_deepscan"

            self._draw_base_field()
            board = ev.flat_board(self.board)
            chest_tiles = [i for i, s in enumerate(board) if s == "SC"]

            ev.reveal_event(self, mode=self.betmode, stratum=0)
            tags = self._roll_tags(self._tiles_all(), 0)
            ev.sweep_segment_event(self, self._tiles_all(), "flood", beep_step=2 if tags else 1, tags=tags)
            if tags:
                ev.update_signal_meter_event(self, self.meter, sum(t["value"] for t in tags))

            self._evaluate_and_dig(0, chest_tiles)
            ev.sweep_end_event(self, "quiet")

            # ---- routing: KAITEN LOCK vs The Big Dig ------------------------
            # 6+ chests on the base reveal -> Kaiten (contract §1.3). 3-5 chests
            # stay Big Dig, unchanged. The buy mode drops straight into Kaiten.
            kaiten = self._kaiten_wanted(chest_tiles)
            if kaiten:
                # base wins so far belong to the base bucket, closed off before
                # the bonus segment adds its own award (same order run_freespin
                # relies on).
                self.win_manager.update_gametype_wins(self.config.basegame_type)
                self.win_manager.reset_spin_win()
                self.run_kaiten(chest_tiles)
                self.evaluate_finalwin()
                cap = float(self.get_current_betmode()._wincap)
                if self.final_win > cap:
                    self.final_win = cap
                    self.book.payout_multiplier = cap
                ev.set_total_event(self, int(round(self.final_win * 100)))
                ev.final_win_event(self, int(round(self.final_win * 100)))
                self.check_repeat()
                continue

            triggered = len(chest_tiles) >= 3 and self.check_freespin_entry()
            if triggered:
                self._trigger_chests = chest_tiles
                scatter_pay = SCATTER_PAY.get(min(len(chest_tiles), 5), 1000)
                self._running_total += scatter_pay
                self.win_manager.update_spinwin(scatter_pay / 100.0)
                self.record({"kind": len(chest_tiles), "symbol": "scatter",
                             "gametype": self.config.basegame_type})
                ev.free_spin_trigger_event(self, chest_tiles, 10, scatter_pay,
                                           "nightdig" if self.night_dig else "bigdig")
                ev.set_total_event(self, self._running_total)

            # move base wins (incl. scatter pay) to the base bucket exactly once
            self.win_manager.update_gametype_wins(self.config.basegame_type)
            self.win_manager.reset_spin_win()

            if triggered:
                self.update_freespin_amount()  # tot_fs = 10
                self.run_freespin()

            self.evaluate_finalwin()
            # enforce the PER-MODE cap (SDK's clamp only uses the global wincap);
            # Deep Scan Sweep is capped at 500x, not 15000x.
            cap = float(self.get_current_betmode()._wincap)
            if self.final_win > cap:
                self.final_win = cap
                self.book.payout_multiplier = cap
            ev.final_win_event(self, int(round(self.final_win * 100)))
            self.check_repeat()

        self.imprint_wins()

    def _draw_base_field(self):
        """Draw the base reveal.

        The SDK's draw_board() has exactly two paths: force_freegame=True forces
        a scatter count, and force_freegame=False REDRAWS UNTIL scatters < 3 (so
        a non-freegame bucket can never trigger anything). The kaiten bucket is
        neither: it wants 6+ chests without claiming a Big Dig freegame, so
        draw_board would silently redraw those 6 chests away and the criteria
        could never be met. Draw it here instead, honouring scatter_triggers.
        """
        if not self.get_current_distribution_conditions().get("force_kaiten", False):
            self.draw_board(emit_event=False)
            return
        want = int(get_random_outcome(
            self.get_current_distribution_conditions().get("scatter_triggers", {6: 1})))
        want = max(want, KAITEN_TRIGGER)
        for _ in range(400):
            self.create_board_reelstrips()
            if self.count_special_symbols("scatter") >= want:
                return
        # The strip could not reach the quota; force the count directly rather
        # than resampling forever (STATUS.md: the wincap hang had this shape).
        self.force_special_board("scatter", want)

    # ---- KAITEN LOCK bonus --------------------------------------------------

    def _kaiten_wanted(self, chest_tiles):
        """Route this round into Kaiten Lock?

        * the `feature_kaiten` buy mode always goes straight in;
        * a natural round goes in on 6+ chests on the base reveal, but only when
          the distribution asked for it (`force_kaiten`) — otherwise a stray 6
          chests inside a plain basegame bucket would silently produce a bonus
          the optimizer never budgeted for. 3-5 chests are untouched: Big Dig.
        """
        if self.betmode == "feature_kaiten":
            return True
        if len(chest_tiles) < KAITEN_TRIGGER:
            return False
        return bool(self.get_current_distribution_conditions().get("force_kaiten", False))

    def _kaiten_plate(self, tile, plate_weights=None, jp_chance=None, jp_weights=None):
        """One landed cell. Jackpot plates land rarely; GRAND never lands."""
        if random.random() < (KAITEN_JP_CHANCE if jp_chance is None else jp_chance):
            key = self._weighted_pick(jp_weights or KAITEN_JP_WEIGHTS)
            art, value = KAITEN_JACKPOTS[key]
            return {"tile": tile, "value": value, "art": art, "jackpot": key}
        art, value = random.choices(
            KAITEN_PLATES, weights=plate_weights or KAITEN_PLATE_WEIGHTS, k=1)[0]
        return {"tile": tile, "value": value, "art": art}

    def run_kaiten(self, chest_tiles):
        """Hold-and-win: the triggering chests become locked plates, 3 respins,
        a lock resets to 3, a dry respin decrements, a cleaver multiplies
        everything locked so far. Ends at 0 respins or GRAND on all 36.

        Money flows through the win manager exactly like run_freespin: the award
        is credited with update_spinwin, moved into the freegame bucket once,
        then reset — so finalWin == payoutMultiplier at book level.
        """
        self.gametype = self.config.freegame_type
        self.triggered_freegame = True

        # The forced-wincap bucket needs a table that can actually REACH 15000x.
        # Ordinary kaiten tops out around p99 ~1000x, so a wincap round would
        # resample forever (measured: 50k+ repeats on one sim) — the same failure
        # the WCAP strip solves for the base game. So the wincap bucket plays the
        # identical loop with a jade-heavy plate table and cleaver-rich respins.
        # The event stream and the §4 money rule are unchanged; only the odds are.
        hot = bool(self.get_current_distribution_conditions().get("force_wincap", False))
        plate_w = KAITEN_WCAP_PLATE_WEIGHTS if hot else KAITEN_PLATE_WEIGHTS
        jp_chance = 0.30 if hot else KAITEN_JP_CHANCE
        lock_base = 0.97 if hot else KAITEN_LOCK_BASE
        lock_expo = 0.25 if hot else KAITEN_LOCK_EXPONENT
        cleaver_p = 0.60 if hot else KAITEN_CLEAVER_CHANCE
        jp_w = {"mini": 10, "minor": 30, "major": 60} if hot else KAITEN_JP_WEIGHTS

        free = [t for t in range(KAITEN_CELLS)]
        used = set()
        locked = []          # every landed cell, in order
        total_mult = 1

        # starting plates = the triggering chest tiles (6+). A buy that landed
        # fewer chests is topped up to the contract's minimum of 6.
        seeds = sorted(set(t for t in chest_tiles if 0 <= t < KAITEN_CELLS))
        if len(seeds) < KAITEN_TRIGGER:
            spare = [t for t in free if t not in seeds]
            random.shuffle(spare)
            seeds = sorted(seeds + spare[: KAITEN_TRIGGER - len(seeds)])
        start_locks = []
        for t in seeds:
            used.add(t)
            start_locks.append(self._kaiten_plate(t, plate_w, jp_chance, jp_w))
        locked.extend(start_locks)
        ev.kaiten_start_event(self, start_locks, KAITEN_START_RESPINS, KAITEN_CELLS)

        respins = KAITEN_START_RESPINS
        while respins > 0 and len(used) < KAITEN_CELLS:
            empty = KAITEN_CELLS - len(used)
            # THE LOCK RATE MUST FALL AS THE BOARD FILLS. Respins reset on every
            # lock, so a flat rate is a loop that only ends on a run of bad luck
            # — which is how an earlier frontend pass filled all 36 and paid the
            # Grand in 10% of rounds. Scaling by the empty fraction is also what
            # the mechanic physically does: plates land in empty slots, and there
            # are fewer of those every time one locks.
            p_hit = lock_base * (empty / KAITEN_CELLS) ** lock_expo
            if random.random() < p_hit:
                n = 2 if (empty >= 2 and random.random() < KAITEN_DOUBLE_LOCK) else 1
                pool = [t for t in free if t not in used]
                random.shuffle(pool)
                new = []
                for t in sorted(pool[:n]):
                    used.add(t)
                    new.append(self._kaiten_plate(t, plate_w, jp_chance, jp_w))
                locked.extend(new)
                ev.kaiten_lock_event(self, new)
                respins = KAITEN_START_RESPINS
                ev.kaiten_respin_event(self, respins, True)
            elif total_mult < KAITEN_CLEAVER_MAX and random.random() < cleaver_p:
                # A cleaver multiplies everything already locked, then locks
                # itself — it consumes the respin without decrementing.
                m = int(self._weighted_pick(KAITEN_CLEAVER_WEIGHTS))
                total_mult *= m
                ev.kaiten_cleaver_event(self, m, total_mult)
            else:
                respins -= 1
                ev.kaiten_respin_event(self, respins, False)

        grand = len(used) >= KAITEN_CELLS
        total_cents = KAITEN_GRAND if grand else sum(c["value"] for c in locked) * total_mult

        # Respect the per-mode ceiling: the book can never pay more than the cap,
        # so the animated total must not either (the frontend clamps identically,
        # but a book that promises more than it pays is the reviewer's catch).
        cap_cents = int(round(float(self.get_current_betmode()._wincap) * 100))
        total_cents = min(total_cents, cap_cents)

        ev.kaiten_end_event(self, total_cents, grand, len(used), total_mult)

        self.win_manager.update_spinwin(total_cents / 100.0)
        self.win_manager.update_gametype_wins(self.config.freegame_type)
        self.win_manager.reset_spin_win()
        self._running_total += total_cents
        self.record({"kind": len(chest_tiles), "symbol": "kaiten",
                     "gametype": self.config.freegame_type})

    # ---- The Big Dig bonus --------------------------------------------------

    def end_freespin(self):
        """SWEEPER emits its own bonusSummary; suppress the SDK's freeSpinEnd
        event (not in the frontend vocabulary)."""
        pass

    def run_freespin(self):
        self.reset_fs_spin()
        self.gametype = self.config.freegame_type
        # Per-bonus concentration tier + which high symbol dominates → the win
        # spread. Low tiers stay junky (small), high tiers cluster a high symbol
        # 8+ so the meter multiplies it into the 1000-15000x band.
        self._bonus_conc = self._weighted_pick(
            {0.0: 40, 0.12: 22, 0.20: 16, 0.30: 12, 0.40: 7, 0.52: 2.4, 0.66: 0.6}
        )
        self._bonus_dom = self._weighted_pick({"H1": 1, "H2": 2, "H3": 4, "H4": 5, "H5": 6})
        # Night Dig / Deep Scan start in the Georgian stratum (design §4.6/§4.7).
        start = 1 if (self.night_dig or getattr(self, "_deepscan", False)) else 0
        while self.fs < self.tot_fs:
            self.fs += 1
            stratum = min(start + (self.fs - 1) // 3, 2)  # deepen every ~3 sweeps
            self._draw_field_from(self._pick_strip(stratum))
            board = ev.flat_board(self.board)
            pipe = next((i for i, s in enumerate(board) if s == "PP"), None)
            refills = [{"tile": i, "symbol": s, "stratum": stratum} for i, s in enumerate(board)]
            ev.sweep_start_event(self, self.fs, self.tot_fs, [stratum] * len(board),
                                 self.meter, pipe, refills, board)

            tags = self._roll_tags(self._tiles_all(), stratum)
            if tags:
                ev.update_signal_meter_event(self, self.meter, sum(t["value"] for t in tags))

            # Deep Scan Sweep: guaranteed coil-slam that doubles the meter (§4.7)
            if getattr(self, "_deepscan", False):
                before = self.meter
                self.meter = max(1, self.meter * 2)
                self.peak_meter = max(self.peak_meter, self.meter)
                ev.deep_scan_event(self, before, self.meter)

            self._evaluate_and_dig(stratum, [])

            # retrigger: 3+ chests in the sweep field award +3 sweeps, hard-capped
            # at 22 total so a chest-rich field can't loop forever.
            chests = [i for i, s in enumerate(board) if s == "SC"]
            if len(chests) >= 3 and self.tot_fs < 22:
                self.tot_fs += 3
                ev.retrigger_event(self, chests, 3, self.tot_fs)

        # move all bonus wins to the freegame bucket exactly once
        self.win_manager.update_gametype_wins(self.config.freegame_type)
        self.win_manager.reset_spin_win()
        ev.bonus_summary_event(self, self._running_total, self.fs, self.deepest_stratum,
                               self.peak_meter, self.top_find)
        self.end_freespin()
