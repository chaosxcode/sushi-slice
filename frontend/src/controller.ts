/**
 * Game controller — the round state machine and all player-facing wiring.
 *
 * Paths: DEMO (mock books from bookgen) and STAKE (RGS bridge; books arrive
 * as round.state). Both feed the same Presenter. Compliance behaviors built
 * in: confirm dialogs on every paid mode + Rally-ON, autoplay confirm + full
 * session lockout (incl. inter-spin gaps and buy→trigger pending), spacebar
 * spin, jurisdiction flags, Watch-or-Skip resume, replay-URL mode with zero
 * session calls, fail-closed handled by boot (main.ts).
 */
import { Book, MODES, ModeId } from './books';
import { generateBook } from './mock/bookgen';
import { Presenter } from './presenter';
import { Hud } from './hud';
import { audio } from './audio';
import { timing } from './anim';
import { askConfirm, closeModal, currentModal, openModal } from './modals';
import { moneyBal } from './currency';
import { sw, sweepDom, isSocial } from './social';
import { renderInfo } from './info';
import { bonusTriggerCard } from './cards';
import {
  StakeBridge,
  eventsOf,
  fromMicros,
  getStakeBridge,
  resolveDefaultBet,
  toMicros,
} from './rgs';

type RoundState = 'idle' | 'resuming' | 'playing' | 'presenting' | 'settling';

const DEMO_LEVELS = [0.1, 0.2, 0.5, 1, 2, 3, 5, 10, 20, 50, 100];

export class Controller {
  private state: RoundState = 'idle';
  private betLevels = DEMO_LEVELS;
  private betIdx = 3;
  private balance = 1000;
  private coil: 'standard' | 'xl' = 'standard';
  private rally = false;
  /**
   * FRESH CATCH AS A MODE, not a one-shot buy. Activated once from the bonus
   * menu, it stays on and every play costs 5x until it is turned off — so a
   * player who wants it repeatedly does not have to walk the menu each round.
   * It is just `feature_deepscan` selected as the active mode, so the published
   * math is untouched: same books, same cost, same RTP.
   */
  private freshCatch = false;
  private autoCount = 0;
  private autoPending = false;
  private autoTimer: number | null = null;
  private buyPending = false;
  private rgs: StakeBridge | null = null;
  private jur: Record<string, boolean> = {};
  private demo = true;

  constructor(
    private presenter: Presenter,
    private hud: Hud,
  ) {}

  // ---------- derived ----------
  get bet(): number {
    return this.betLevels[this.betIdx];
  }
  private get autoplaying(): boolean {
    return this.autoCount > 0 || this.autoPending || this.autoTimer != null;
  }
  private get locked(): boolean {
    return this.state !== 'idle' || this.autoplaying || this.buyPending;
  }
  activeMode(): ModeId {
    // Fresh Catch outranks Rush — the two are mutually exclusive (there is no
    // combined book) and toggling either one clears the other.
    if (this.freshCatch) return 'feature_deepscan';
    if (this.rally) return 'base_rally';
    return this.coil === 'xl' ? 'base_xl' : 'base_standard';
  }
  private spinCost(): number {
    return this.bet * MODES[this.activeMode()].cost;
  }

  // ---------- boot ----------
  async init(): Promise<void> {
    this.rgs = getStakeBridge();
    this.demo = !this.rgs;
    if (this.rgs?.auth) {
      const a = this.rgs.auth;
      const cfg = a.config;
      if (cfg?.betLevels?.length) {
        this.betLevels = cfg.betLevels.map(fromMicros).filter((v) => v > 0).sort((x, y) => x - y);
      } else if (cfg?.minBet && cfg?.maxBet) {
        // no operator levels supplied: synthesize min..max stepping by stepBet
        const min = fromMicros(cfg.minBet);
        const max = fromMicros(cfg.maxBet);
        const step = cfg.stepBet ? fromMicros(cfg.stepBet) : min;
        const lv: number[] = [];
        for (let v = min; v <= max + 1e-9 && lv.length < 500; v += step) lv.push(Number(v.toFixed(6)));
        if (lv.length) this.betLevels = lv;
      }
      // operator min/max always bound whatever list we ended up with
      const lo = cfg?.minBet != null ? fromMicros(cfg.minBet) : 0;
      const hi = cfg?.maxBet != null ? fromMicros(cfg.maxBet) : Infinity;
      this.betLevels = this.betLevels.filter((v) => v >= lo && v <= hi);
      if (!this.betLevels.length) this.betLevels = [lo > 0 ? lo : 1];
      // Stake approval: when /authenticate returns an ACTIVE round (the player was
      // interrupted mid-round), display the bet level THAT round was played at.
      // The operator default applies only when there is no active round.
      const roundBet =
        a.round?.active === true && a.round.amount != null ? fromMicros(a.round.amount) : null;
      const def = roundBet ?? resolveDefaultBet(cfg, 1);
      const fi = this.betLevels.findIndex((l) => Math.abs(l - def) < 1e-9);
      // a restored round's bet need not sit exactly on a level (the operator's list
      // can change between sessions) — snap to the nearest rather than silently
      // falling back to the lowest, which is the very bug this fixes
      const nearest = (t: number) =>
        this.betLevels.reduce((b, l, i) => (Math.abs(l - t) < Math.abs(this.betLevels[b] - t) ? i : b), 0);
      this.betIdx = fi >= 0 ? fi : roundBet != null ? nearest(roundBet) : 0;
      if (a.balance) this.balance = fromMicros(a.balance.amount);
      const j = cfg?.jurisdiction ?? {};
      this.jur = j as Record<string, boolean>;
      if ((j as { disabledTurbo?: boolean }).disabledTurbo) {
        // (its row is hidden anyway now — this stays so the flag keeps working
        // if Turbo is ever put back on screen)
        document.getElementById('turbo-btn')!.style.display = 'none';
      }
      if ((j as unknown as { disabledAutoplay?: boolean }).disabledAutoplay) {
        // BOTH autoplay controls. This only hid the menu one — the kit bar has
        // its own #btn-auto, so in a jurisdiction that forbids autoplay the
        // button was still sitting on the bar, live. (The buy path already
        // handles both; this one was missed when the bar was added.)
        document.getElementById('auto-btn')!.style.display = 'none';
        document.getElementById('btn-auto')!.style.display = 'none';
      }
      if ((j as unknown as { disabledBuyFeature?: boolean }).disabledBuyFeature) {
        document.getElementById('row-buy')!.style.display = 'none';
        document.getElementById('btn-buy')!.style.display = 'none';
      }
      const jf = j as unknown as Record<string, boolean | number>;
      if (jf.displaySessionTimer) {
        const el = document.getElementById('session-timer')!;
        el.style.display = 'block';
        const t0 = Date.now();
        setInterval(() => {
          const s = Math.floor((Date.now() - t0) / 1000);
          el.textContent = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        }, 1000);
      }
      if (jf.displayNetPosition) {
        document.getElementById('net-block')!.style.display = 'block';
      }
      if (jf.displayRTP) {
        document.getElementById('rtp-inline')!.style.display = 'block';
      }
      this.minRoundMs = Number(jf.minimumRoundDuration ?? 0) * 1000 || 0;
      // disabledSuperTurbo / disabledSlamstop: this game ships neither a
      // super-turbo tier nor a slam-stop; single turbo stays legal.
    }
    this.wireControls();
    this.refresh();

    // dev/QA hook (demo mode only): force a specific outcome bucket
    if (!this.rgs) {
      (window as unknown as { __hs?: unknown }).__hs = {
        spin: (criteria?: string, mode?: string) => {
          this.forcedCriteria = criteria as never;
          void this.spin((mode as ModeId) ?? undefined);
        },
      };
    }

  }

  /** Watch-or-Skip on an active round left open server-side. Call AFTER the
   *  loader is gone (a modal behind the loader would deadlock the boot). */
  async maybeOfferResume(): Promise<void> {
    const round = this.rgs?.auth?.round;
    if (round?.active === true) {
      await this.offerResume(round);
    }
  }

  // ---------- resume ----------
  private async offerResume(round: NonNullable<StakeBridge['auth']>['round'] & object): Promise<void> {
    const events = eventsOf(round as { state?: unknown; events?: unknown } as never);
    const sweeps = (events as Array<{ type: string; totalSweeps?: number; sweep?: number }>).filter(
      (e) => e.type === 'sweepStart',
    );
    const body = document.getElementById('resume-body')!;
    body.textContent = sweeps.length
      ? sw(`You have an unfinished round (cut ${sweeps[sweeps.length - 1]?.sweep ?? 1} of ${sweeps[sweeps.length - 1]?.totalSweeps ?? sweeps.length}).`)
      : sw('You have an unfinished round.');
    this.state = 'resuming';
    this.refresh();
    openModal('m-resume');
    await new Promise<void>((resolve) => {
      const watch = document.getElementById('resume-watch') as HTMLButtonElement;
      const skip = document.getElementById('resume-skip') as HTMLButtonElement;
      const betMicro = (round as { amount?: number }).amount ?? toMicros(this.bet);
      const bet = fromMicros(betMicro);
      const done = async (mode: 'watch' | 'skip') => {
        watch.onclick = null;
        skip.onclick = null;
        closeModal();
        this.state = 'presenting';
        this.refresh();
        try {
          if (mode === 'watch' && events.length) {
            const book: Book = {
              id: 0,
              payoutMultiplier: Math.round(((round as { payoutMultiplier?: number }).payoutMultiplier ?? 0) * 100),
              events: events as unknown as Book['events'],
              criteria: 'small',
            };
            await this.presenter.present(book, { bet });
          } else {
            const payout = fromMicros((round as { payout?: number }).payout ?? 0);
            this.hud.setWin(payout, bet, true);
          }
        } finally {
          await this.settle((round as { payoutMultiplier?: number }).payoutMultiplier ?? 0);
          this.state = 'idle';
          this.refresh();
          resolve();
        }
      };
      watch.onclick = () => void done('watch');
      skip.onclick = () => void done('skip');
    });
  }

  // ---------- settle ----------
  private async settle(wirePayoutMultiplier: number): Promise<void> {
    if (!this.rgs) return;
    // zero-payout rounds auto-close on the RGS; end-round only credits wins
    if (wirePayoutMultiplier > 0) {
      try {
        const r = await this.rgs.endRound();
        if (r.balance) this.balance = fromMicros(r.balance.amount);
      } catch {
        try {
          const b = await this.rgs.balance();
          if (b.balance) this.balance = fromMicros(b.balance.amount);
        } catch {
          /* keep local */
        }
      }
      this.hud.setBalance(this.balance);
    }
  }

  // ---------- spin ----------
  /** @returns whether a round actually started (buy flow resets on false) */
  async spin(mode?: ModeId): Promise<boolean> {
    if (this.state !== 'idle') return false;
    const m = mode ?? this.activeMode();
    const cost = this.bet * MODES[m].cost;
    if (this.balance < cost) {
      this.stopAutoplay();
      this.hud.flashMessage('Balance too low for this play.');
      return false;
    }
    this.state = 'playing';
    this.hud.resetWin();
    this.presenter.resetTracking();
    this.refresh();
    audio.play('ui_click');
    const roundStart = performance.now();
    this.updateNet(-cost);

    let started = true;
    try {
      let book: Book;
      let bet = this.bet;
      if (this.rgs) {
        const resp = await this.rgs.play(toMicros(this.bet), m.toUpperCase());
        if (resp.balance) {
          this.balance = fromMicros(resp.balance.amount);
          this.hud.setBalance(this.balance);
        }
        const events = eventsOf(resp.round ?? null);
        if (!events.length) throw new Error('Empty state in round');
        book = {
          id: 0,
          payoutMultiplier: Math.round((resp.round?.payoutMultiplier ?? 0) * 100),
          events: events as unknown as Book['events'],
          criteria: 'small',
        };
      } else {
        // demo wallet
        this.balance -= cost;
        this.hud.setBalance(this.balance);
        book = generateBook(m, undefined, this.forcedCriteria ?? undefined);
        this.forcedCriteria = null;
      }

      this.state = 'presenting';
      await this.presenter.present(book, {
        bet,
        onEventIndex: (idx) => {
          // mid-round checkpoint for long bonuses (fire-and-forget)
          if (this.rgs && book.events.length > 25 && idx % 20 === 0) {
            void this.rgs.event(String(idx)).catch(() => {});
          }
        },
      });

      this.state = 'settling';
      const winX = book.payoutMultiplier / 100;
      this.updateNet(winX * bet);
      if (this.rgs) {
        await this.settle(winX);
      } else {
        this.balance += winX * bet;
        this.hud.setBalance(this.balance);
      }
      // jurisdictional minimum round duration (overrides turbo)
      const elapsed = performance.now() - roundStart;
      if (this.minRoundMs > elapsed) {
        await new Promise((r) => setTimeout(r, this.minRoundMs - elapsed));
      }
    } catch (err) {
      this.stopAutoplay();
      started = false; // a caught error means the round did not cleanly start/settle
      // distinct UX per RGS error class: limit/location/maintenance messages
      // must never read as "retry into play"
      const code = (err as { code?: string })?.code ?? '';
      const blocking = code === 'ERR_GLE' || code === 'ERR_LOC' || code === 'ERR_MAINTENANCE';
      // a blocking / insufficient-balance rejection placed NO bet — undo the net
      // debit from line above so the readout doesn't show a phantom loss
      if (blocking || code === 'ERR_IB') this.updateNet(cost);
      const msgs: Record<string, string> = {
        ERR_GLE: 'This play would exceed a limit on your account. The bet was not placed.',
        ERR_LOC: 'Play is not available from your current location.',
        ERR_MAINTENANCE: 'The game server is briefly down for maintenance. Please try again in a few minutes.',
        ERR_IB: 'Balance too low for this play.',
      };
      document.getElementById('error-body')!.textContent = sw(
        msgs[code] ?? 'Connection hiccup. Your balance is safe — the round will resolve when you reconnect.',
      );
      const retry = document.getElementById('error-retry') as HTMLButtonElement;
      retry.textContent = sw(blocking || code === 'ERR_IB' ? 'OK' : 'Retry');
      openModal('m-error');
      await new Promise<void>((res) => (retry.onclick = () => { retry.onclick = null; closeModal(); res(); }));
      if (this.rgs && !blocking) {
        // best-effort recovery: settle anything left open + refresh balance
        try { await this.rgs.endRound(); } catch { /* no open round */ }
        try {
          const b = await this.rgs.balance();
          if (b.balance) this.balance = fromMicros(b.balance.amount);
          this.hud.setBalance(this.balance);
        } catch { /* offline */ }
      }
      if (new URLSearchParams(location.search).get('debug') === '1') console.error(err);
    } finally {
      this.buyPending = false;
      this.state = 'idle';
      this.refresh();
      this.maybeAutoNext();
    }
    return started;
  }

  // ---------- autoplay ----------
  private maybeAutoNext(): void {
    if (this.autoCount <= 0) return;
    this.autoCount--;
    this.updateAutoBadge();
    if (this.autoCount <= 0) {
      this.stopAutoplay();
      return;
    }
    if (this.balance < this.spinCost()) {
      this.stopAutoplay();
      this.hud.flashMessage('Autoplay stopped — balance too low.');
      return;
    }
    this.autoPending = true;
    this.autoTimer = window.setTimeout(() => {
      this.autoTimer = null;
      this.autoPending = false;
      void this.spin();
    }, 380);
  }

  private stopAutoplay(): void {
    this.autoCount = 0;
    this.autoPending = false;
    if (this.autoTimer) {
      clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    this.updateAutoBadge();
    this.refresh();
  }

  private updateAutoBadge(): void {
    const b = document.getElementById('auto-btn')!;
    // the running badge doubles as the stop control: stop glyph + remaining
    b.textContent = this.autoCount > 0 ? `■ ${this.autoCount}` : ''; // idle shows the autoplay art alone
    b.classList.toggle('on', this.autoCount > 0);
    // The kit's bar carries its own autoplay button. `.on` is all it needs: the
    // CSS swaps its ↻ glyph for the ✕ and tints it, so the bar shows the same
    // stop affordance as the menu row without a second badge to keep in sync.
    const bar = document.getElementById('btn-auto');
    if (bar) {
      bar.classList.toggle('on', this.autoCount > 0);
      bar.setAttribute('aria-label', this.autoCount > 0 ? 'Stop Auto Play' : 'Auto Play');
    }
  }

  // ---------- UI wiring ----------
  private refresh(): void {
    this.hud.setBet(this.bet);
    // name the mode that is inflating the cost, so TOTAL PLAY explains itself
    this.hud.setTotalPlay(
      this.spinCost(),
      this.freshCatch ? sw('Fresh Catch') : this.rally ? sw('Rush') : undefined,
    );
    this.hud.setBalance(this.balance);
    // While autoplay runs the spin button doubles as STOP (see its click handler)
    // and must stay live mid-round — Stake requires autoplay be stoppable at any
    // time, and reaching it via the hamburger menu alone does not satisfy that.
    // A stray click cannot start a round: spin() returns early unless state==='idle'.
    this.hud.setSpinEnabled(this.autoplaying || (this.state === 'idle' && !this.autoPending));
    const lock = this.locked;
    // hacksaw-ui-kit host contract #3: true while a round runs — the bar turns
    // its reload glyph off this. Published from syncControls() because that
    // already runs on every state change, so it cannot drift from `locked`.
    document.body.classList.toggle('busy', lock);
    (document.getElementById('btn-bet-down') as HTMLButtonElement).disabled = lock || this.betIdx === 0;
    (document.getElementById('btn-bet-up') as HTMLButtonElement).disabled = lock || this.betIdx === this.betLevels.length - 1;
    (document.getElementById('open-buy') as HTMLButtonElement).disabled = lock;
    (document.getElementById('btn-buy') as HTMLButtonElement).disabled = lock;
    // the bar's coin reads ACTIVE while Fresh Catch is the running mode
    document.getElementById('btn-buy')!.classList.toggle('active', this.freshCatch);
    document.body.classList.toggle('fresh-catch', this.freshCatch);
    const freshEl = document.getElementById('fresh-toggle') as HTMLInputElement | null;
    if (freshEl) {
      freshEl.checked = this.freshCatch;
      freshEl.disabled = lock;
    }
    (document.getElementById('coil-btn') as HTMLButtonElement).disabled = lock;
    (document.getElementById('rally-toggle') as HTMLInputElement).disabled = lock;
  }

  private wireControls(): void {
    const $ = (id: string) => document.getElementById(id)!;

    const uiBlocked = () => {
      if (currentModal() != null) return true;
      const loader = document.getElementById('loader');
      return !!loader && loader.style.display !== 'none' && loader.offsetParent !== null;
    };
    $('btn-spin').addEventListener('click', () => {
      if (uiBlocked()) return;
      if (this.autoplaying) {
        this.stopAutoplay();
        return;
      }
      void this.spin();
    });

    // spacebar → spin; HOLD it down to keep spinning (honour jurisdiction)
    if (!(this.jur as { disabledSpacebar?: boolean }).disabledSpacebar) {
      let spaceHeld = false;
      let spinLooping = false;
      const runHeldSpins = async () => {
        if (spinLooping) return; // one loop at a time
        spinLooping = true;
        while (spaceHeld && !uiBlocked() && !this.autoplaying) {
          const ok = await this.spin();
          if (!ok) break; // busy / low balance / error → end the held streak
        }
        spinLooping = false;
      };
      window.addEventListener('keydown', (e) => {
        if (e.code !== 'Space') return;
        e.preventDefault();
        if (e.repeat) return; // ignore OS key-repeat; round completion drives the loop
        if (uiBlocked()) return;
        if (this.autoplaying) { this.stopAutoplay(); return; }
        spaceHeld = true;
        void runHeldSpins();
      });
      window.addEventListener('keyup', (e) => {
        if (e.code === 'Space') spaceHeld = false;
      });
    }
    // never allow scroll keys to move the frame
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
    });

    $('btn-bet-down').addEventListener('click', () => {
      if (this.locked || this.betIdx === 0) return;
      this.betIdx--;
      audio.play('ui_click');
      this.refresh();
    });
    $('btn-bet-up').addEventListener('click', () => {
      if (this.locked || this.betIdx === this.betLevels.length - 1) return;
      this.betIdx++;
      audio.play('ui_click');
      this.refresh();
    });

    $('turbo-btn').addEventListener('click', () => {
      timing.turbo = !timing.turbo;
      $('turbo-btn').classList.toggle('on', timing.turbo);
      audio.play('ui_click');
    });

    $('btn-menu').addEventListener('click', () => openModal('m-menu'));
    $('open-info').addEventListener('click', () => {
      renderInfo(this.bet);
      openModal('m-info');
    });

    // sound — on-screen mute button and the menu toggle stay in lockstep
    const soundToggle = $('sound-toggle') as HTMLInputElement;
    const soundBtn = $('sound-btn') as HTMLButtonElement;
    const syncSound = () => {
      soundToggle.checked = !audio.muted;
      // plain wood in both states — a gold "on" here would fight the gold
      // spin button directly above it
      soundBtn.classList.toggle('muted', audio.muted);
      soundBtn.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
    };
    syncSound();
    soundToggle.addEventListener('change', () => {
      audio.setMuted(!soundToggle.checked);
      syncSound();
    });
    soundBtn.addEventListener('click', () => {
      audio.setMuted(!audio.muted);
      syncSound();
      audio.play('ui_click');
    });

    // coil select
    $('coil-btn').addEventListener('click', () => {
      this.markCoilCards();
      openModal('m-coil');
    });
    $('coil-std').addEventListener('click', () => this.setCoil('standard'));
    $('coil-xl').addEventListener('click', () => void this.setCoilXl());

    // rally
    // Fresh Catch switch — ON routes through the SAME confirm the bonus card
    // uses (onBuyAccept), so the two entry points can never disagree about what
    // switching it on costs. OFF is immediate; nobody should need a dialog to
    // stop spending more.
    const freshToggle = $('fresh-toggle') as HTMLInputElement;
    freshToggle.addEventListener('change', () => {
      if (this.locked) {
        freshToggle.checked = this.freshCatch;
        return;
      }
      if (!freshToggle.checked) {
        this.setFreshCatch(false);
        return;
      }
      freshToggle.checked = false; // the confirm re-checks it on success
      void this.onBuyAccept('feature_deepscan');
    });

    const rallyToggle = $('rally-toggle') as HTMLInputElement;
    rallyToggle.addEventListener('change', () => void this.onRallyToggle(rallyToggle));

    // buy menu
    $('open-buy').addEventListener('click', () => this.openBuyMenu());
    $('btn-buy').addEventListener('click', () => {
      if (uiBlocked()) return;
      audio.play('ui_click');
      this.openBuyMenu();
    });
    // adjust the play amount from inside the buy modal (kept in sync with the HUD)
    $('buy-bet-down').addEventListener('click', () => {
      if (this.locked || this.betIdx === 0) return;
      this.betIdx--;
      audio.play('ui_click');
      this.refreshBuyModal();
      this.refresh();
    });
    $('buy-bet-up').addEventListener('click', () => {
      if (this.locked || this.betIdx === this.betLevels.length - 1) return;
      this.betIdx++;
      audio.play('ui_click');
      this.refreshBuyModal();
      this.refresh();
    });
    // Each bonus card owns its own action button — no select-then-accept step.
    // The paid CONFIRM still stands between the click and the play; onBuyAccept
    // is what raises it, so the compliance path is unchanged.
    document.querySelectorAll<HTMLButtonElement>('.bc-go[data-go]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        audio.play('ui_click');
        void this.onBuyAccept(btn.dataset.go as ModeId);
      });
    });

    // autoplay — reachable from the menu row AND from the kit bar's own button.
    // One handler, two triggers: a second copy would drift the moment either
    // path changed.
    const onAuto = () => {
      if (this.autoplaying) {
        this.stopAutoplay();
        return;
      }
      if (this.state !== 'idle') return;
      this.selectedAuto = 0;
      ($('auto-start') as HTMLButtonElement).disabled = true;
      $('auto-cost').textContent = '';
      document.querySelectorAll('#auto-counts .wood-btn').forEach((b) => b.classList.remove('on'));
      openModal('m-auto');
    };
    $('auto-btn').addEventListener('click', onAuto);
    $('btn-auto').addEventListener('click', () => {
      if (uiBlocked()) return;
      audio.play('ui_click');
      onAuto();
    });
    document.querySelectorAll<HTMLButtonElement>('#auto-counts [data-n]').forEach((b) => {
      b.addEventListener('click', () => {
        document.querySelectorAll('#auto-counts .wood-btn').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.selectedAuto = Number(b.dataset.n);
        $('auto-cost').textContent = sw(
          `${this.selectedAuto} automatic spins at ${moneyBal(this.spinCost())} per spin.`,
        );
        sweepDom($('m-auto'));
        ($('auto-start') as HTMLButtonElement).disabled = false;
        audio.play('ui_click');
      });
    });
    $('auto-start').addEventListener('click', () => {
      if (!this.selectedAuto) return;
      closeModal();
      this.autoCount = this.selectedAuto;
      this.updateAutoBadge();
      this.refresh();
      audio.play('ui_confirm');
      void this.spin();
    });
  }

  private selectedAuto = 0;
  private forcedCriteria: import('./books').BookCriteria | null = null;
  private minRoundMs = 0;
  private netPosition = 0;

  private updateNet(delta: number): void {
    this.netPosition += delta;
    const el = document.getElementById('net-value');
    if (el) {
      el.textContent = (this.netPosition >= 0 ? '+' : '−') + moneyBal(Math.abs(this.netPosition));
    }
  }

  private markCoilCards(): void {
    document.getElementById('coil-std')!.classList.toggle('selected', this.coil === 'standard');
    document.getElementById('coil-xl')!.classList.toggle('selected', this.coil === 'xl');
  }

  private setCoil(c: 'standard' | 'xl'): void {
    if (this.locked) return;
    this.coil = c;
    (document.getElementById('coil-btn') as HTMLButtonElement).textContent =
      c === 'xl' ? 'XL Yanagiba 300mm' : 'Standard 240mm';
    this.markCoilCards();
    audio.play('ui_confirm');
    closeModal();
  }

  private async setCoilXl(): Promise<void> {
    if (this.locked) return;
    if (this.rally) {
      // no XL+Rally combo exists — inform and switch rally off
      const ok = await askConfirm({
        title: 'Blade Select',
        message: sw('Rush is available on the Standard blade only. Switching to the XL blade turns Rush off. Continue?'),
      });
      if (!ok) return;
      this.rally = false;
      (document.getElementById('rally-toggle') as HTMLInputElement).checked = false;
    }
    this.setCoil('xl');
  }

  private async onRallyToggle(el: HTMLInputElement): Promise<void> {
    if (this.locked) {
      el.checked = this.rally;
      return;
    }
    if (!el.checked) {
      this.rally = false;
      this.refresh();
      return;
    }
    // toggle-ON requires confirm with the new full cost
    el.checked = false;
    let msg = `Rush raises every spin's cost by 25% for double Golden Bento frequency. New cost per spin: ${moneyBal(this.bet * 1.25)}. Confirm?`;
    if (this.coil === 'xl') {
      msg = `Rush runs on the Standard blade only — your blade will switch to Standard. ` + msg;
    }
    const ok = await askConfirm({ title: 'Rush', message: sw(msg) });
    if (!ok) return;
    if (this.coil === 'xl') this.setCoil('standard');
    // MUTUALLY EXCLUSIVE, and it has to be enforced HERE as well as in
    // setFreshCatch. `activeMode()` prefers Fresh Catch, so with both flags set
    // the game plays feature_deepscan at 5x while the UI shows Rush at 1.25x —
    // the player is charged four times what the screen says.
    if (this.freshCatch) {
      this.freshCatch = false;
      this.hud.flashMessage('Fresh Catch off — Rush on', 1500);
    }
    this.rally = true;
    el.checked = true;
    this.refresh();
  }

  /** Flip the Fresh Catch mode on/off and re-sync everything that shows it. */
  private setFreshCatch(on: boolean): void {
    this.freshCatch = on;
    // mutually exclusive with Rush — there is no combined book
    if (on && this.rally) {
      this.rally = false;
      (document.getElementById('rally-toggle') as HTMLInputElement).checked = false;
    }
    this.hud.flashMessage(on ? 'FRESH CATCH ON — every play' : 'Fresh Catch off', 1500);
    audio.play('ui_confirm');
    this.refresh();
  }

  private openBuyMenu(): void {
    if (this.locked) return;
    this.refreshBuyModal();
    openModal('m-buy');
  }

  /** Sync the buy modal's play amount, per-tier prices, affordability and +/- bounds. */
  private refreshBuyModal(): void {
    (document.getElementById('buy-bet-value') as HTMLElement).textContent = moneyBal(this.bet);
    document.querySelectorAll<HTMLElement>('[data-cost]').forEach((el) => {
      const mult = Number(el.dataset.cost);
      el.textContent = moneyBal(this.bet * mult);
    });
    // Repriced off the CURRENT play amount every time, never baked — and a card
    // the balance cannot cover is dimmed with its own button disabled, so the
    // price is right there as the reason.
    document.querySelectorAll<HTMLElement>('.bonus-card[data-buy]').forEach((card) => {
      const mode = card.dataset.buy as ModeId;
      const cost = this.bet * MODES[mode].cost;
      const can = this.balance >= cost;
      // the two MODE cards report their on/off state; the two bonus cards don't
      const isFresh = mode === 'feature_deepscan';
      const isRush = mode === 'base_rally';
      const on = (isFresh && this.freshCatch) || (isRush && this.rally);
      // an ACTIVE mode is never "too expensive to turn off"
      card.classList.toggle('broke', !can && !on);
      card.classList.toggle('on', on);
      const go = card.querySelector<HTMLButtonElement>('.bc-go');
      if (go) {
        go.disabled = !can && !on;
        if (isFresh || isRush) {
          go.textContent = on ? sw('Turn Off') : sw('Activate');
          go.classList.toggle('off', on);
        }
      }
    });
    (document.getElementById('buy-bet-down') as HTMLButtonElement).disabled = this.betIdx === 0;
    (document.getElementById('buy-bet-up') as HTMLButtonElement).disabled = this.betIdx === this.betLevels.length - 1;
  }

  private async onBuyAccept(mode: ModeId): Promise<void> {
    if (this.locked) return;
    const meta = MODES[mode];
    const cost = this.bet * meta.cost;
    // FRESH CATCH IS A MODE TOGGLE, not a purchase. Activating it does not spend
    // anything here — the 5x is charged per play, by spin(), like any other mode.
    // So it takes its own confirm (the cost per play), and turning it OFF takes
    // none at all.
    // RUSH is the other mode toggle. It already had a confirm flow behind the
    // menu switch — reuse it verbatim rather than writing a second one, so the
    // card and the switch can never disagree about what turning it on means.
    if (mode === 'base_rally') {
      closeModal();
      const el = document.getElementById('rally-toggle') as HTMLInputElement;
      if (this.rally) {
        el.checked = false;
        this.rally = false;
        this.refresh();
        return;
      }
      el.checked = true;
      await this.onRallyToggle(el);
      return;
    }
    if (mode === 'feature_deepscan') {
      closeModal();
      if (this.freshCatch) {
        this.setFreshCatch(false);
        return;
      }
      const ok = await askConfirm({
        title: sw('Fresh Catch'),
        message: sw(
          `Turn Fresh Catch ON. Every play costs ${moneyBal(cost)} until you turn it off, and each one has a guaranteed catch with the Heat Meter doubled. Max win 500x. Confirm?`,
        ),
        confirmLabel: sw('Activate'),
      });
      if (!ok || this.locked) return;
      this.setFreshCatch(true);
      return; // no briefing card: it is a MODE, not a bonus round (owner call)
    }
    closeModal();
    const messages: Record<string, string> = {
      feature_deepscan: `FRESH CATCH — one guaranteed Fresh Catch, cut to Belly. Cost: ${moneyBal(cost)}. Max win 500x. Confirm?`,
      feature_bigdig: `THE BIG SLICE — 10 fresh cuts, depth & Heat carry. Cost: ${moneyBal(cost)}. Max win 15,000x. Confirm?`,
      feature_kaiten: `KAITEN LOCK — 6 plates lock the belt, every new plate resets 3 respins, cleavers multiply everything locked. Cost: ${moneyBal(cost)}. Max win 15,000x. Confirm?`,
      feature_nightdig: `MIDNIGHT SERVICE — starts at Belly, double tags, no Bad Fugu for 3 cuts. Cost: ${moneyBal(cost)}. Max win 15,000x. Confirm?`,
    };
    const ok = await askConfirm({
      title: sw('Get Bonus'),
      message: sw(messages[mode]),
      confirmLabel: sw('Get Bonus'),
    });
    if (!ok) return;
    if (this.locked) return; // state may have moved while the confirm was up
    if (this.balance < cost) {
      this.hud.flashMessage('Balance too low for this bonus.');
      return;
    }
    this.buyPending = true;
    this.refresh();
    // BRIEF THE PLAYER ON WHAT THEY JUST BOUGHT. A naturally-triggered bonus
    // gets this card from the presenter's `freeSpinTrigger` handler, but a
    // bought book starts already inside the bonus and never fires that event —
    // so buying it was the one path with no explanation at all. Same card, same
    // copy; the presenter is told to skip its own so it cannot show twice.
    // (Fresh Catch and Rush are mode toggles and returned above, so by here the
    // mode is only ever one of the two 10-cut bonuses.)
    this.presenter.suppressTriggerCard = true;
    await bonusTriggerCard(
      10,
      mode === 'feature_kaiten' ? 'kaiten' : mode === 'feature_nightdig' ? 'nightdig' : 'bigdig',
    );
    const started = await this.spin(mode);
    if (!started) {
      // a swallowed start must never leave the purchase lock latched
      this.buyPending = false;
      this.hud.flashMessage('This bonus could not start. Nothing was charged.');
      this.refresh();
    }
  }
}
