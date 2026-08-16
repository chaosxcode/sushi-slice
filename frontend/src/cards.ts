/**
 * Feature cards — the bonus trigger takeover and the end-of-bonus summary
 * (museum plaque). Block until the player taps Continue (or auto-continue
 * after a hold in autoplay/turbo).
 */
import { ms } from './anim';
import { moneyWin } from './currency';
import { sw, sweepDom } from './social';
import { SYMBOL_NAMES, SymbolId } from './books';

const el = (id: string) => document.getElementById(id)!;

function showCard(opts: {
  title: string;
  sub: string;
  amount?: string;
  /** animate the amount from 0 → value instead of a static string */
  countUp?: { value: number; bet: number };
  stats?: string;
  /** the briefing — one line per rule that CHANGES for this feature */
  bullets?: string[];
  plaque?: boolean;
  /** symbol/art image URLs shown above the title (chests, top find) */
  art?: string[];
  btn: string;
  autoMs?: number;
}): Promise<void> {
  el('fc-title').textContent = sw(opts.title);
  el('fc-sub').textContent = sw(opts.sub);
  const amountEl = el('fc-amount');
  const hasAmount = Boolean(opts.amount || opts.countUp);
  amountEl.textContent = opts.countUp ? moneyWin(0, opts.countUp.bet) : (opts.amount ?? '');
  amountEl.style.display = hasAmount ? 'block' : 'none';
  el('fc-stats').textContent = opts.stats ? sw(opts.stats) : '';
  const bullets = el('fc-bullets');
  bullets.innerHTML = '';
  bullets.classList.toggle('show', Boolean(opts.bullets?.length));
  for (const line of opts.bullets ?? []) {
    const li = document.createElement('li');
    // <b> is the only markup these carry, and it is authored here rather than
    // taken from data — so innerHTML is safe and keeps the emphasis.
    li.innerHTML = line;
    bullets.appendChild(li);
  }
  (el('fc-plaque') as HTMLImageElement).style.display = opts.plaque ? 'block' : 'none';
  el('fc-inner').classList.toggle('has-plaque', Boolean(opts.plaque));
  const art = el('fc-art');
  art.innerHTML = '';
  art.classList.toggle('show', Boolean(opts.art?.length));
  for (const src of opts.art ?? []) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    art.appendChild(img);
  }
  const btn = el('fc-btn') as HTMLButtonElement;
  btn.textContent = sw(opts.btn);
  el('feature-card').classList.add('open');
  sweepDom(el('feature-card'));
  let raf = 0;
  if (opts.countUp) {
    const { value, bet } = opts.countUp;
    const dur = ms(Math.min(2200, 700 + value * 6), 900);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      amountEl.textContent = moneyWin(value * k, bet);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  return new Promise((resolve) => {
    let done = false;
    const card = el('feature-card');
    const closeBtn = el('fc-close');
    const finish = () => {
      if (done) return;
      done = true;
      btn.onclick = null;
      closeBtn.onclick = null;
      card.onpointerdown = null;
      if (raf) cancelAnimationFrame(raf);
      if (opts.countUp) amountEl.textContent = moneyWin(opts.countUp.value, opts.countUp.bet);
      card.classList.remove('open');
      resolve();
    };
    btn.onclick = finish;
    closeBtn.onclick = finish;
    // TAP ANYWHERE to dismiss — nobody should be trapped hunting for a button.
    // Armed after a short grace period: this card opens immediately after the
    // click that bought the bonus, and without the delay a fast double-click
    // dismisses it before a single word has been read.
    const ARM_MS = 450;
    setTimeout(() => {
      if (!done) card.onpointerdown = finish;
    }, ARM_MS);
    if (opts.autoMs) setTimeout(finish, opts.autoMs);
  });
}

// feature_deepscan books carry a copy-pasted Big Dig trigger event (totalSweeps: 10,
// bonusMode: 'bigdig') even though the feature runs a single sweep — so the copy
// comes from `kind` (read off the book's mode), never from the event's fields.
/**
 * THE BONUS BRIEFING. This is the only moment the player is guaranteed to be
 * looking at nothing else, so it says exactly what is about to happen and how
 * it differs from a normal round — not just the feature's name. One line per
 * rule that CHANGES; anything true of the base game is left out.
 */
type BonusKind = 'bigdig' | 'nightdig' | 'deepscan' | 'kaiten';

const BONUS_BRIEF: Record<BonusKind, { title: string; sub: string; bullets: string[] }> = {
  deepscan: {
    title: 'FRESH CATCH',
    sub: 'One cut. One catch, guaranteed.',
    bullets: [
      'You get <b>one cut</b>, and it is played for you.',
      'A matching run is <b>guaranteed</b> to surface — this cut cannot come up empty.',
      'The <b>Heat Meter doubles</b> on the catch, and your win is multiplied by it.',
      'Pays up to <b>500× your play amount</b>.',
    ],
  },
  bigdig: {
    title: 'THE BIG SLICE',
    sub: 'Ten cuts. Everything carries.',
    bullets: [
      'You get <b>10 cuts</b>, each on a fresh counter.',
      '<b>Heat carries across all ten</b> — it never resets between cuts, so it climbs all the way through.',
      'Depth carries too: you keep cutting down through <b>Top Cut → Belly → Toro</b>, and deeper layers pay more.',
      'A Bad Fugu ends <b>only that cut</b>, never the bonus.',
      '<b>3+ Golden Bentos</b> on a fresh counter awards <b>+3 cuts</b>, up to 22.',
      'Everything you win is paid <b>once, at the end</b>. Up to 15,000×.',
    ],
  },
  nightdig: {
    title: 'MIDNIGHT SERVICE',
    sub: 'Ten cuts, and the counter starts hot.',
    bullets: [
      'Everything The Big Slice does — <b>10 cuts, Heat and depth carry</b>, retriggers to 22.',
      'You <b>start at Belly</b>, one layer down, so the first cut is already paying deeper.',
      '<b>Every Heat tag counts double</b> for the whole bonus.',
      '<b>No Bad Fugu for the first 3 cuts</b> — you cannot be cut short early.',
      'Pays once at the end. Up to <b>15,000×</b>.',
    ],
  },
  kaiten: {
    title: 'KAITEN LOCK',
    sub: 'Lock the belt. Fill the counter.',
    bullets: [
      'The <b>6 plates that triggered it lock in place</b>, and you get <b>3 respins</b>.',
      'Every <b>new plate that lands locks too</b> and <b>resets the respins to 3</b>.',
      'No new plate means <b>one respin gone</b>. At zero, you are paid the sum of every plate locked.',
      'A <b>cleaver multiplies everything already locked</b> — up to ×10 — then locks in itself.',
      'Fill <b>all 36 slots</b> and you take the <b>Grand</b>.',
      'Paid <b>once, at the end</b>. Up to 15,000×.',
    ],
  },
};

export function bonusTriggerCard(
  totalSweeps: number,
  kind: BonusKind,
): Promise<void> {
  const b = BONUS_BRIEF[kind];
  // The retrigger count is live, so the headline reflects the real number of
  // cuts rather than the nominal ten. Kaiten does not play cuts at all, so it
  // keeps its own subtitle.
  const sub = kind === 'deepscan' || kind === 'kaiten' ? b.sub : `${totalSweeps} cuts. Everything carries.`;
  return showCard({
    title: b.title,
    sub,
    bullets: b.bullets,
    art: [kind === 'kaiten' ? 'assets/kaiten/plate_09.webp' : 'assets/symbols/SC.webp'],
    btn: kind === 'kaiten' ? 'Start the Belt' : 'Start Slicing',
    // long enough to actually READ the briefing before autoplay moves on
    autoMs: ms(9000, 5000),
  });
}

export function bonusSummaryCard(opts: {
  totalWin: number;
  bet: number;
  sweepsPlayed: number;
  peakMeter: number;
  topFind: { symbol: SymbolId; amount: number };
  deepestStratum: number;
}): Promise<void> {
  const strata = ['Top Cut', 'Belly', 'Toro'];
  return showCard({
    title: 'SERVICE COMPLETE',
    sub: 'Your total for the service',
    countUp: { value: opts.totalWin, bet: opts.bet },
    stats: `${opts.sweepsPlayed} cuts · peak Heat x${opts.peakMeter} · deepest: ${strata[opts.deepestStratum]} · best plate: ${SYMBOL_NAMES[opts.topFind.symbol]}`,
    plaque: true,
    art: [`assets/symbols/${opts.topFind.symbol}.webp`],
    btn: 'Collect',
    autoMs: ms(9000, 4500),
  });
}
