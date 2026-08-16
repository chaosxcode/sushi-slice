/**
 * SWEEPER book-event vocabulary — the math/frontend contract (design doc §5).
 *
 * One book per round: { id, payoutMultiplier (hundredths of bet), events[], criteria }.
 * Amounts inside events are hundredths-of-bet (100 = 1.00x). Wire money is micro-units.
 * Tile indices 0–35, row-major, row 0 top, col 0 left, on a 6×6 field.
 */

export type SymbolId =
  | 'H1' // King's Crown
  | 'H2' // Silver Chalice
  | 'H3' // Jewelled Ring
  | 'H4' // Golden Buckle
  | 'H5' // Hammered Penny
  | 'L1' // Horseshoe
  | 'L2' // Rusty Spoon
  | 'L3' // Bottle Cap
  | 'L4' // Ring Pull
  | 'SC' // Hoard Chest (scatter)
  | 'PP'; // The Pipe (stop tile)

export type Stratum = 0 | 1 | 2; // Topsoil | Georgian | King's Hoard

export type ModeId =
  | 'base_standard'
  | 'base_xl'
  | 'base_rally'
  | 'feature_deepscan'
  | 'feature_bigdig'
  | 'feature_nightdig'
  | 'feature_kaiten';

export interface TagDrop {
  tile: number;
  value: number; // multiplier value (x2..x100)
  band: 1 | 2 | 3;
}

export interface EvReveal {
  index: number;
  type: 'reveal';
  board: SymbolId[]; // 36 entries, the truth for this stratum state (rendered face-down)
  stratumMap: Stratum[]; // 36 entries
  pipeTile: number | null;
  chestTiles: number[];
  mode: ModeId;
}

export interface EvSweepSegment {
  index: number;
  type: 'sweepSegment';
  tiles: number[]; // 1 = flip, 4-9 = flood
  kind: 'flip' | 'flood';
  beepStep: 1 | 2 | 3 | 4;
  tags: TagDrop[];
  coilPath: number[];
}

export interface EvUpdateSignalMeter {
  index: number;
  type: 'updateSignalMeter';
  value: number; // new meter total
  delta: number;
  source: 'tags' | 'deepScan';
}

export interface EvDeepScan {
  index: number;
  type: 'deepScan';
  meterBefore: number;
  meterAfter: number;
}

export interface WinGroup {
  symbol: SymbolId;
  count: number;
  tiles: number[];
  basePay: number; // hundredths of bet
  meter: number;
  amount: number; // basePay × meter (hundredths of bet)
  equation: string; // "12× Nigiri 25.0x × HEAT x27 = 675.0x"
}

export interface EvWinInfo {
  index: number;
  type: 'winInfo';
  wins: WinGroup[];
  totalWin: number; // this evaluation's total (hundredths of bet)
}

export interface EvSetWin {
  index: number;
  type: 'setWin';
  amount: number;
  winLevel: 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

export interface EvUpdateGrid {
  index: number;
  type: 'updateGrid';
  clearedTiles: number[];
  slides: Array<{ from: number; to: number }>;
  incoming: Array<{ tile: number; symbol: SymbolId; stratum: Stratum }>;
  newStratumMap: Stratum[];
  depthReached: Stratum;
}

export interface EvPipeStrike {
  index: number;
  type: 'pipeStrike';
  tile: number;
  gag: 'micro' | 'geyser';
  variant: 1 | 2 | 3;
  depthAtStrike: Stratum;
}

export interface EvSweepEnd {
  index: number;
  type: 'sweepEnd';
  reason: 'pipe' | 'quiet';
}

export interface EvFreeSpinTrigger {
  index: number;
  type: 'freeSpinTrigger';
  chestTiles: number[];
  totalSweeps: number;
  scatterPay: number; // hundredths of bet
  bonusMode: 'bigdig' | 'nightdig';
}

export interface EvSetTotalWin {
  index: number;
  type: 'setTotalWin';
  amount: number; // round-cumulative, monotonically increasing
}

export interface EvFinalWin {
  index: number;
  type: 'finalWin';
  amount: number; // must equal payoutMultiplier
}

export interface EvSweepStart {
  index: number;
  type: 'sweepStart';
  sweep: number;
  totalSweeps: number;
  stratumMap: Stratum[];
  meter: number;
  pipeTile: number | null;
  refills: Array<{ tile: number; symbol: SymbolId; stratum: Stratum }>;
  board?: SymbolId[]; // full field truth at sweep start (for resume fast-forward)
}

export interface EvRetrigger {
  index: number;
  type: 'retrigger';
  chestTiles: number[];
  addedSweeps: number;
  totalSweeps: number;
}

export interface EvBonusSummary {
  index: number;
  type: 'bonusSummary';
  totalWin: number;
  sweepsPlayed: number;
  deepestStratum: Stratum;
  peakMeter: number;
  topFind: { symbol: SymbolId; amount: number };
}

// --- KAITEN LOCK (hold-and-win) ---------------------------------------------
// A locked cell is either a PRIZE PLATE (a bet-multiple, `value` in hundredths
// of bet) or a fixed JACKPOT award (`jackpot` set: mini/minor/major). GRAND is
// never a landed cell — it is awarded by filling all 36, and rides on kaitenEnd.
// `art` is the plate artwork key so the client never has to derive a look from a
// number; the math owns which plate a value is worn as.
export type KaitenJackpot = 'mini' | 'minor' | 'major';

export interface KaitenCell {
  tile: number;
  value: number; // hundredths of bet (40 = 0.4x)
  art: string; // 'plate_01'..'plate_11' | 'jp_mini' | 'jp_minor' | 'jp_major'
  jackpot?: KaitenJackpot;
}

export interface EvKaitenStart {
  index: number;
  type: 'kaitenStart';
  locks: KaitenCell[]; // the triggering plates, already locked
  respins: number; // starting respins (3)
  cells: number; // board size (36)
}

export interface EvKaitenLock {
  index: number;
  type: 'kaitenLock';
  locks: KaitenCell[]; // new plates that landed this respin (never empty)
}

export interface EvKaitenRespin {
  index: number;
  type: 'kaitenRespin';
  left: number; // respins remaining AFTER this respin resolved
  reset: boolean; // true when a new lock reset the counter to full
}

export interface EvKaitenCleaver {
  index: number;
  type: 'kaitenCleaver';
  mult: number; // 2 | 3 | 5 | 10
  totalMult: number; // running product after this cleaver
}

export interface EvKaitenEnd {
  index: number;
  type: 'kaitenEnd';
  totalWin: number; // hundredths of bet — the bonus's whole award
  grand: boolean; // all 36 filled
  filled: number; // cells locked at the end
  totalMult: number;
}

export type BookEvent =
  | EvReveal
  | EvSweepSegment
  | EvUpdateSignalMeter
  | EvDeepScan
  | EvWinInfo
  | EvSetWin
  | EvUpdateGrid
  | EvPipeStrike
  | EvSweepEnd
  | EvFreeSpinTrigger
  | EvSetTotalWin
  | EvFinalWin
  | EvSweepStart
  | EvRetrigger
  | EvBonusSummary
  | EvKaitenStart
  | EvKaitenLock
  | EvKaitenRespin
  | EvKaitenCleaver
  | EvKaitenEnd;

export type BookCriteria =
  | 'dead'
  | 'nearmiss'
  | 'small'
  | 'nice'
  | 'big'
  | 'mega'
  | 'epic'
  | 'trigger'
  /** a base round that naturally dropped into Kaiten Lock */
  | 'kaiten'
  | 'maxwin';

export interface Book {
  id: number;
  payoutMultiplier: number; // hundredths of bet (finalWin must equal this)
  events: BookEvent[];
  criteria: BookCriteria;
}

// --- Static tables shared by generator, presenter, and info tab ---

export const COLS = 6;
export const ROWS = 6;
export const TILES = COLS * ROWS;
export const MIN_MATCH = 8;
export const MAX_WIN_X = 15000; // x-bet; deepscan mode caps at 500

/** Pays in hundredths-of-bet by count band: [8-9, 10-11, 12+] */
export const PAYTABLE: Record<Exclude<SymbolId, 'SC' | 'PP'>, [number, number, number]> = {
  H1: [1000, 2500, 5000],
  H2: [400, 1000, 2500],
  H3: [250, 600, 1500],
  H4: [150, 400, 1000],
  H5: [100, 250, 750],
  L1: [80, 180, 500],
  L2: [60, 150, 400],
  L3: [50, 120, 300],
  L4: [40, 100, 250],
};

/** Scatter chest pays by count: 3 → 200, 4 → 500, 5+ → 1000 (hundredths of bet). */
export function scatterPay(count: number): number {
  if (count >= 5) return 1000;
  if (count === 4) return 500;
  if (count === 3) return 200;
  return 0;
}

// equationLine() displays only the LAST word of a name, so every last word here
// has to be unique or two symbols read identically in a win line.
export const SYMBOL_NAMES: Record<SymbolId, string> = {
  H1: 'Ikura Gunkan',
  H2: 'Tuna Nigiri',
  H3: 'Octopus',
  H4: 'Twin Cleavers',
  H5: 'Tamago',
  L1: 'Wasabi',
  L2: 'Soy Bottle',
  L3: 'Chopsticks',
  L4: 'Fish Bones',
  SC: 'Golden Bento',
  PP: 'Bad Fugu',
};

export const TAG_BANDS: Record<1 | 2 | 3, number[]> = {
  1: [2, 3, 4, 5],
  2: [6, 8, 10, 15, 20],
  3: [25, 50, 100],
};

// --- KAITEN LOCK tables ------------------------------------------------------
// The plate LADDER, cheapest to dearest, exactly as the design doc's colour/price
// chart. Values are hundredths of bet so they share the book's unit; art is the
// generated plate key. Both the math and the client read this one table, so a
// value can never be worn as the wrong plate.
export const KAITEN_PLATES: Array<{ art: string; value: number }> = [
  { art: 'plate_01', value: 40 },
  { art: 'plate_02', value: 60 },
  { art: 'plate_03', value: 100 },
  { art: 'plate_04', value: 200 },
  { art: 'plate_05', value: 300 },
  { art: 'plate_06', value: 500 },
  { art: 'plate_07', value: 1000 },
  { art: 'plate_08', value: 1500 },
  { art: 'plate_09', value: 2500 },
  { art: 'plate_10', value: 5000 },
  { art: 'plate_11', value: 10000 },
];

/** Fixed jackpot awards. GRAND is fill-all-36 only and never lands as a cell. */
export const KAITEN_JACKPOTS: Array<{
  key: KaitenJackpot | 'grand';
  art: string;
  value: number; // hundredths of bet
  label: string;
  lands: boolean;
}> = [
  { key: 'mini', art: 'jp_mini', value: 2000, label: 'Mini', lands: true },
  { key: 'minor', art: 'jp_minor', value: 5000, label: 'Minor', lands: true },
  { key: 'major', art: 'jp_major', value: 50000, label: 'Major', lands: true },
  // THE GRAND IS THE MAX WIN — 15,000x, the game's ceiling.
  // A completely full 36-cell board only averages ~114x from plates alone, so
  // the plates cannot carry the top end; the Grand is it. Owner's call is
  // "sky is the limit", so filling all 36 pays the max win rather than the
  // design doc's original 5,000x placeholder.
  { key: 'grand', art: 'jp_grand', value: 1500000, label: 'Grand', lands: false },
];

export const KAITEN_CELLS = 36;
export const KAITEN_START_RESPINS = 3;
/** Plates needed on the base reveal to trigger the bonus naturally. */
export const KAITEN_TRIGGER = 6;

export interface ModeMeta {
  id: ModeId;
  label: string;
  cost: number; // x bet
  maxWinX: number;
  rtp: string; // displayed to the last decimal
  bonus: boolean;
}

export const MODES: Record<ModeId, ModeMeta> = {
  base_standard: { id: 'base_standard', label: 'Base Game', cost: 1, maxWinX: 15000, rtp: '96.65', bonus: false },
  base_xl: { id: 'base_xl', label: 'XL Yanagiba', cost: 1, maxWinX: 15000, rtp: '96.65', bonus: false },
  base_rally: { id: 'base_rally', label: 'Rush', cost: 1.25, maxWinX: 15000, rtp: '96.65', bonus: false },
  feature_deepscan: { id: 'feature_deepscan', label: 'Fresh Catch', cost: 5, maxWinX: 500, rtp: '96.65', bonus: false },
  feature_bigdig: { id: 'feature_bigdig', label: 'The Big Slice', cost: 80, maxWinX: 15000, rtp: '96.65', bonus: true },
  feature_nightdig: { id: 'feature_nightdig', label: 'Midnight Service', cost: 400, maxWinX: 15000, rtp: '96.65', bonus: true },
  // Kaiten Lock — the hold-and-win. Cost sits between Big Slice and Midnight per
  // the design doc; the optimizer owns the final number, this is the entry price
  // it is tuned against. Shares the global 15,000x ceiling: the 5,000x GRAND is
  // the top LANDED award, not the cap, because cleavers multiply above it.
  feature_kaiten: { id: 'feature_kaiten', label: 'Kaiten Lock', cost: 100, maxWinX: 15000, rtp: '96.65', bonus: true },
};

/** Row/col helpers. */
export const rowOf = (t: number): number => Math.floor(t / COLS);
export const colOf = (t: number): number => t % COLS;
export const tileAt = (row: number, col: number): number => row * COLS + col;

export function neighbors(t: number): number[] {
  const r = rowOf(t);
  const c = colOf(t);
  const out: number[] = [];
  if (r > 0) out.push(tileAt(r - 1, c));
  if (r < ROWS - 1) out.push(tileAt(r + 1, c));
  if (c > 0) out.push(tileAt(r, c - 1));
  if (c < COLS - 1) out.push(tileAt(r, c + 1));
  return out;
}

/** Equation line: "12× Chalice 25.0x × SIGNAL x27 = 675.0x" (base word swapped at display). */
export function equationLine(count: number, symbol: SymbolId, basePay: number, meter: number, amount: number): string {
  const short = SYMBOL_NAMES[symbol].replace(/^The /, '').split(' ').pop();
  const fmt = (h: number) => (h / 100).toFixed(h % 100 === 0 ? 0 : 1);
  return `${count}× ${short} ${fmt(basePay)}x × HEAT x${meter} = ${fmt(amount)}x`;
}
