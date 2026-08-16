/**
 * KAITEN LOCK book invariants. Generates thousands of books and checks the
 * rules the math will also have to obey, so the frontend contract is pinned
 * down BEFORE the math is written against it.
 *
 * This is the cheap, exhaustive half of the testing; qa-kaiten.mjs is the
 * expensive, visual half. Run: npx tsx tools/qa-kaiten-books.ts
 */
import { generateBook } from '../src/mock/bookgen';
import {
  BookEvent,
  EvKaitenCleaver,
  EvKaitenEnd,
  EvKaitenLock,
  EvKaitenRespin,
  EvKaitenStart,
  KAITEN_CELLS,
  KAITEN_JACKPOTS,
  KAITEN_PLATES,
  KAITEN_START_RESPINS,
  MODES,
  ModeId,
} from '../src/books';

let failures = 0;
const bad = (msg: string): void => {
  if (failures < 20) console.error(`FAIL: ${msg}`);
  failures++;
};

const PLATE_VALUES = new Set(KAITEN_PLATES.map((p) => p.value));
const JP_BY_KEY = new Map(KAITEN_JACKPOTS.map((j) => [j.key, j]));
const GRAND = JP_BY_KEY.get('grand')!.value;

/** Check one book's kaiten segment against every rule that must hold. */
function checkKaiten(events: BookEvent[], label: string, payout: number, cap: number): boolean {
  const seg = events.filter((e) => String(e.type).startsWith('kaiten'));
  if (!seg.length) return false;

  const start = seg.filter((e) => e.type === 'kaitenStart');
  const end = seg.filter((e) => e.type === 'kaitenEnd');
  if (start.length !== 1) bad(`${label}: ${start.length} kaitenStart events (want exactly 1)`);
  if (end.length !== 1) bad(`${label}: ${end.length} kaitenEnd events (want exactly 1)`);
  if (seg[0].type !== 'kaitenStart') bad(`${label}: segment does not open with kaitenStart`);
  if (seg[seg.length - 1].type !== 'kaitenEnd') bad(`${label}: segment does not close with kaitenEnd`);

  // indices must be unbroken across the WHOLE book, segment included
  events.forEach((e, i) => {
    if (typeof e.index === 'number' && e.index !== i) {
      bad(`${label}: event ${i} carries index ${e.index}`);
    }
  });

  const s = seg[0] as unknown as EvKaitenStart;
  if (s.respins !== KAITEN_START_RESPINS) bad(`${label}: starts with ${s.respins} respins`);
  if (s.cells !== KAITEN_CELLS) bad(`${label}: board is ${s.cells} cells`);
  if (s.locks.length < 6) bad(`${label}: triggered with only ${s.locks.length} plates (want 6+)`);

  const occupied = new Set<number>();
  let sum = 0;
  let mult = 1;
  let respins = KAITEN_START_RESPINS;

  const takeLocks = (locks: EvKaitenStart['locks']): void => {
    for (const l of locks) {
      if (l.tile < 0 || l.tile >= KAITEN_CELLS) bad(`${label}: lock on tile ${l.tile}`);
      if (occupied.has(l.tile)) bad(`${label}: tile ${l.tile} locked twice`);
      occupied.add(l.tile);
      if (l.jackpot) {
        const j = JP_BY_KEY.get(l.jackpot);
        if (!j) bad(`${label}: unknown jackpot '${l.jackpot}'`);
        else {
          if (!j.lands) bad(`${label}: ${l.jackpot} landed as a cell but must not`);
          if (l.value !== j.value) bad(`${label}: ${l.jackpot} paid ${l.value}, table says ${j.value}`);
        }
      } else if (!PLATE_VALUES.has(l.value)) {
        bad(`${label}: plate value ${l.value} is not on the ladder`);
      }
      sum += l.value;
    }
  };

  takeLocks(s.locks);

  for (const e of seg.slice(1)) {
    if (e.type === 'kaitenLock') {
      const l = e as unknown as EvKaitenLock;
      if (!l.locks.length) bad(`${label}: an empty kaitenLock event`);
      takeLocks(l.locks);
      respins = KAITEN_START_RESPINS;
    } else if (e.type === 'kaitenRespin') {
      const r = e as unknown as EvKaitenRespin;
      if (r.reset) {
        if (r.left !== KAITEN_START_RESPINS) bad(`${label}: a reset left ${r.left} respins`);
        respins = KAITEN_START_RESPINS;
      } else {
        respins -= 1;
        if (r.left !== respins) bad(`${label}: respins say ${r.left}, expected ${respins}`);
      }
      if (r.left < 0) bad(`${label}: respins went negative`);
    } else if (e.type === 'kaitenCleaver') {
      const c = e as unknown as EvKaitenCleaver;
      if (![2, 3, 5, 10].includes(c.mult)) bad(`${label}: cleaver x${c.mult} is off-table`);
      mult *= c.mult;
      if (c.totalMult !== mult) bad(`${label}: totalMult ${c.totalMult}, expected ${mult}`);
    }
  }

  const k = seg[seg.length - 1] as unknown as EvKaitenEnd;
  if (k.filled !== occupied.size) bad(`${label}: filled=${k.filled} but ${occupied.size} tiles locked`);
  if (k.totalMult !== mult) bad(`${label}: end totalMult=${k.totalMult}, expected ${mult}`);
  if (k.grand !== (occupied.size >= KAITEN_CELLS)) {
    bad(`${label}: grand=${k.grand} with ${occupied.size}/${KAITEN_CELLS} filled`);
  }
  // THE MONEY RULE: the award is the sum of what locked times the cleavers,
  // unless every cell filled, which pays the Grand instead.
  const want = k.grand ? GRAND : sum * mult;
  if (k.totalWin !== want) bad(`${label}: kaitenEnd pays ${k.totalWin}, the plates say ${want}`);
  if (payout > cap) bad(`${label}: payout ${payout} exceeds the mode cap ${cap}`);
  return true;
}

/** finalWin must equal payoutMultiplier, and setTotalWin must never go down. */
function checkMoney(events: BookEvent[], label: string, payout: number): void {
  const finals = events.filter((e) => e.type === 'finalWin') as unknown as Array<{ amount: number }>;
  if (!finals.length) bad(`${label}: no finalWin event`);
  for (const f of finals) {
    if (f.amount !== payout) bad(`${label}: finalWin ${f.amount} != payoutMultiplier ${payout}`);
  }
  let last = -1;
  for (const e of events) {
    if (e.type === 'setTotalWin') {
      const a = (e as unknown as { amount: number }).amount;
      if (a < last) bad(`${label}: setTotalWin went backwards (${last} -> ${a})`);
      last = a;
    }
  }
}

// --- bought rounds ---------------------------------------------------------
const N = 3000;
let grands = 0;
let jackpots = 0;
let cleavers = 0;
let maxWin = 0;
let totalX = 0;

for (let i = 0; i < N; i++) {
  const b = generateBook('feature_kaiten');
  const events = b.events as unknown as BookEvent[];
  const cap = MODES.feature_kaiten.maxWinX * 100;
  if (!checkKaiten(events, `buy#${i}`, b.payoutMultiplier, cap)) {
    bad(`buy#${i}: a bought book with no kaiten segment`);
    continue;
  }
  checkMoney(events, `buy#${i}`, b.payoutMultiplier);
  if (events[0].type !== 'reveal') bad(`buy#${i}: does not open on a reveal`);
  const end = events.find((e) => e.type === 'kaitenEnd') as unknown as EvKaitenEnd;
  if (end.grand) grands++;
  jackpots += events
    .filter((e) => e.type === 'kaitenStart' || e.type === 'kaitenLock')
    .reduce((a, e) => a + (e as unknown as EvKaitenLock).locks.filter((l) => l.jackpot).length, 0);
  cleavers += events.filter((e) => e.type === 'kaitenCleaver').length;
  const x = b.payoutMultiplier / 100;
  maxWin = Math.max(maxWin, x);
  totalX += x;
}

console.log(`\nBOUGHT (${N} books, ${MODES.feature_kaiten.cost}x cost)`);
console.log(`   mean ${(totalX / N).toFixed(1)}x   max ${maxWin.toFixed(0)}x`);
console.log(`   RTP-if-shipped-as-is ${((totalX / N / MODES.feature_kaiten.cost) * 100).toFixed(1)}%  <- the optimizer's job, not the mock's`);
console.log(`   grands ${grands}   jackpot plates ${jackpots}   cleavers ${cleavers}`);

// --- natural triggers ------------------------------------------------------
const BASE_N = 4000;
const modes: ModeId[] = ['base_standard', 'base_xl', 'base_rally'];
let natural = 0;
let checked = 0;
for (let i = 0; i < BASE_N; i++) {
  const mode = modes[i % modes.length];
  const b = generateBook(mode);
  const events = b.events as unknown as BookEvent[];
  if (!events.some((e) => e.type === 'kaitenStart')) continue;
  natural++;
  const cap = MODES[mode].maxWinX * 100;
  checkKaiten(events, `nat#${i}`, b.payoutMultiplier, cap);
  checkMoney(events, `nat#${i}`, b.payoutMultiplier);
  // a natural trigger must sit INSIDE a real base round, not replace it
  if (events[0].type !== 'reveal') bad(`nat#${i}: does not open on a base reveal`);
  const startAt = events.findIndex((e) => e.type === 'kaitenStart');
  if (startAt < 2) bad(`nat#${i}: the bonus starts at index ${startAt}, so no base round played`);
  checked++;
}
console.log(`\nNATURAL (${BASE_N} base spins)`);
console.log(`   triggered ${natural} times = 1 in ${(BASE_N / Math.max(natural, 1)).toFixed(0)} (mock rate)`);
console.log(`   ${checked} segments fully checked`);

// forcing it must always work, or the dev hook and QA script are unreliable
let forcedOk = 0;
for (let i = 0; i < 200; i++) {
  const b = generateBook('base_standard', undefined, 'kaiten' as never);
  if ((b.events as unknown as BookEvent[]).some((e) => e.type === 'kaitenStart')) forcedOk++;
}
if (forcedOk !== 200) bad(`forcing 'kaiten' only triggered ${forcedOk}/200 times`);
else console.log(`   forced trigger 200/200`);

console.log(failures ? `\nRESULT: FAIL (${failures} problems)` : '\nRESULT: PASS');
process.exit(failures ? 1 : 0);
