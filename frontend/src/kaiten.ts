/**
 * KAITEN LOCK — hold-and-win presentation layer.
 *
 * DRIVEN BY REAL BOOK EVENTS. `play()` consumes the kaiten* events the math
 * emits (see books.ts: kaitenStart / kaitenLock / kaitenRespin / kaitenCleaver
 * / kaitenEnd) and renders them. It decides NOTHING about outcomes — every
 * plate, value, cleaver and total arrives in the book. `demoRound()` at the
 * bottom exists ONLY for `?kaiten=demo`, the art-review harness, and is never
 * reachable from a real round.
 *
 * MATERIALS, NOT CSS BOXES. The first pass drew every panel as a rounded div
 * with a gradient, which is exactly why it read as a dashboard instead of a
 * game. Frames, plaques and the belt are now generated art (panel/plaque/belt2)
 * used as real materials, and the type is the game's own Bungee display face
 * rather than a fallback sans. That combination is most of the "expensive" look.
 *
 * SELF-CONTAINED PRESENTATION. This file, its injected stylesheet and
 * public/assets/kaiten/ are the whole feature surface; it imports only the
 * shared book vocabulary, never the game's runtime.
 */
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
  KaitenCell,
} from './books';

const A = 'assets/kaiten';

const PLATES = KAITEN_PLATES;

const JP = KAITEN_JACKPOTS.map((j) => ({
  key: j.key,
  art: j.art,
  value: j.value,
  label: j.label,
}));

const COLS = 6;
const CELLS = KAITEN_CELLS;
const START_RESPINS = KAITEN_START_RESPINS;

/** What a locked slot displays. Values are hundredths of bet, as in the book. */
type Cell = { value: number; art: string; label?: string };

const cellOf = (k: KaitenCell): Cell => ({
  value: k.value,
  art: k.art,
  label: k.jackpot ? (JP.find((j) => j.key === k.jackpot)?.label ?? undefined) : undefined,
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Book units are hundredths of bet; the board talks in x-bet. */
const fmt = (cents: number) => {
  const x = cents / 100;
  return x >= 100 ? x.toFixed(0) : x % 1 ? x.toFixed(1) : x.toFixed(0);
};

const CSS = `
#loader{display:none!important}
/* The backdrop lives OUTSIDE .kt-root so the game canvas (holding the real
   animated mascot) can be raised BETWEEN the two. See the mascot note below. */
.kt-back{position:fixed;inset:0;z-index:8990;overflow:hidden;pointer-events:none;
  opacity:0;transition:opacity .5s}
.kt-back.on{opacity:1}
/* While the bonus runs the canvas draws ONLY the mascot (the board is hidden),
   so it can be lifted over the backdrop without dragging the game up with it. */
body.kt-on #game-container{z-index:8995}
body.kt-on #game-container canvas{pointer-events:none}
.kt-root{position:fixed;inset:0;z-index:9000;overflow:hidden;
  font-family:'GDTitle','Baloo2',system-ui,sans-serif;
  opacity:0;transition:opacity .5s;--pink:#ff2d9b;--cyan:#4ee6ff;--gold:#ffd75e}
.kt-root.on{opacity:1}
.kt-bg{position:absolute;inset:-4%;background:#070a1c center/cover no-repeat;
  filter:blur(4px) saturate(1.2) brightness(.5);transform:scale(1.05)}
.kt-wash{position:absolute;inset:0;
  background:radial-gradient(65% 50% at 50% 44%,rgba(255,45,155,.22),transparent 70%),
             radial-gradient(90% 70% at 50% 100%,rgba(78,230,255,.14),transparent 72%)}
.kt-vig{position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(115% 90% at 50% 46%,transparent 34%,rgba(2,3,12,.94) 100%)}
.kt-rays{position:absolute;left:50%;top:46%;width:170vmin;height:170vmin;
  transform:translate(-50%,-50%);background-size:contain;background-repeat:no-repeat;
  background-position:center;opacity:0;mix-blend-mode:screen;pointer-events:none;
  transition:opacity .8s;animation:kt-spin 50s linear infinite}
@keyframes kt-spin{to{transform:translate(-50%,-50%) rotate(360deg)}}

/* ---- the mascot -------------------------------------------------------- */
/* THE REAL MASCOT, not a still. She is the game's own animated Pixi sprite —
   the same atlases, the same ambient loop, the same reactions — shown through
   this overlay rather than re-created in CSS.

   That is why the backdrop is a SEPARATE fixed element (.kt-back) instead of a
   child of .kt-root: .kt-root has a z-index and an opacity transition, so it
   forms a stacking context and nothing outside it can be interleaved with its
   children. Splitting the backdrop out leaves a gap in the stack for the game
   canvas to sit in:

     HUD (14) < .kt-back (8990) < game canvas (8995) < .kt-root stage (9000)

   The board is hidden while this runs, so the only thing the canvas still draws
   is her. Nothing is duplicated: no second Pixi app, no second copy of the
   ~20MB sheets in VRAM, and every animation already wired up keeps working.

   The previous static frame is kept only as a FALLBACK (.kt-ron.still) for the
   case where the overlay is opened with no game behind it (?kaiten=demo). */
.kt-ron.still{position:absolute;left:0;bottom:0;height:88vmin;aspect-ratio:480/1019;
  background:url('assets/kaiten/ron_still.webp') center bottom/contain no-repeat;
  pointer-events:none;z-index:2;transform-origin:50% 100%;
  filter:drop-shadow(0 0 30px rgba(255,45,155,.30)) drop-shadow(0 12px 24px rgba(0,0,0,.65));
  animation:kt-breathe 4.2s ease-in-out infinite}
@keyframes kt-breathe{50%{transform:translateY(-.8%) scaleY(1.008)}}
@media (max-aspect-ratio:1/1){.kt-ron.still{display:none}}

.kt-stage{position:relative;height:100%;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:1vmin;padding:1vmin;padding-left:34vmin}

/* ---- jackpot ladder on real plaque art -------------------------------- */
.kt-jp{display:flex;gap:.7vmin;width:min(62vw,66vmin)}
.kt-jpi{flex:1;position:relative;display:flex;align-items:center;justify-content:center;
  gap:.6vmin;padding:.5vmin}
.kt-jpi img{width:4vmin;height:4vmin;object-fit:contain;flex:none;
  filter:drop-shadow(0 0 5px rgba(255,215,94,.5))}
.kt-jpi div{line-height:1.05;text-align:left}
.kt-jpi u{display:block;text-decoration:none;font-size:clamp(6px,1.05vmin,11px);
  letter-spacing:.12em;color:#ffd75ecc;text-transform:uppercase}
.kt-jpi b{display:block;font-size:clamp(10px,1.7vmin,18px);color:#fff;
  text-shadow:0 0 8px rgba(255,215,94,.8)}
.kt-jpi.won{animation:kt-boost .7s}

/* ---- the board, inside the generated ornate frame ---------------------- */
.kt-board{position:relative;width:min(62vw,66vmin);aspect-ratio:1;
  filter:drop-shadow(0 18px 34px rgba(0,0,0,.68)) drop-shadow(0 0 18px rgba(78,230,255,.08))}
.kt-panel{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat;
  pointer-events:none;z-index:3;filter:drop-shadow(0 14px 40px rgba(0,0,0,.7))}
.kt-grid{position:absolute;inset:0;display:grid;grid-template-columns:repeat(${COLS},1fr);
  grid-auto-rows:1fr;gap:.5vmin;isolation:isolate}
.kt-grid::before{content:'';position:absolute;inset:-.45vmin;z-index:8;pointer-events:none;
  border:.14vmin solid rgba(142,225,255,.24);border-radius:1.1vmin;
  box-shadow:inset .18vmin .18vmin .28vmin rgba(255,255,255,.14),
    inset -.28vmin -.34vmin .5vmin rgba(0,0,0,.72),0 0 1.4vmin rgba(78,230,255,.12)}
.kt-cell{position:relative;border-radius:8%;overflow:hidden;
  border:1px solid rgba(151,218,255,.16);
  background:linear-gradient(145deg,#121b38 0%,#090d20 46%,#050714 100%);
  box-shadow:inset .16vmin .16vmin .22vmin rgba(207,244,255,.16),
    inset -.22vmin -.28vmin .42vmin rgba(0,0,0,.8),0 .16vmin .28vmin rgba(0,0,0,.55)}
/* A static bevel makes each unopened tile read as thick smoked glass. */
.kt-cell::before{content:'';position:absolute;inset:0;z-index:1;pointer-events:none;
  border-radius:inherit;
  background:linear-gradient(90deg,rgba(78,230,255,.28),transparent 13%,transparent 85%,rgba(255,45,155,.26)),
    linear-gradient(145deg,rgba(225,249,255,.13),transparent 22%,transparent 72%,rgba(0,0,0,.38)),
    radial-gradient(90% 70% at 25% 8%,rgba(78,230,255,.08),transparent 62%);
  box-shadow:inset .18vmin 0 .28vmin rgba(78,230,255,.24),
    inset -.18vmin 0 .28vmin rgba(255,45,155,.22),
    inset 0 0 0 .12vmin rgba(220,248,255,.1);
  animation:kt-glass-rim 3.8s ease-in-out infinite alternate}
@keyframes kt-glass-rim{
  from{filter:brightness(.82);opacity:.72}
  to{filter:brightness(1.35);opacity:1}}
/* One soft specular band crosses each cell with a stagger based on its board
   coordinate. Together those delays read as a single light rolling diagonally
   over the board, while filled cells stop reflecting so prizes stay legible. */
.kt-cell::after{content:'';position:absolute;left:-72%;top:-42%;width:42%;height:190%;
  z-index:1;pointer-events:none;opacity:0;transform:rotate(17deg);
  background:linear-gradient(90deg,transparent,rgba(94,224,255,.12) 24%,
    rgba(241,253,255,.62) 50%,rgba(255,66,177,.12) 76%,transparent);
  filter:blur(.08vmin);mix-blend-mode:screen;
  animation:kt-glass-pass 7.4s cubic-bezier(.35,.05,.18,1) infinite;
  animation-delay:var(--kt-wave-delay,0s)}
@keyframes kt-glass-pass{
  0%,56%{left:-72%;opacity:0}
  60%{opacity:.08}
  67%{opacity:.68}
  77%{left:132%;opacity:.18}
  80%,100%{left:132%;opacity:0}}
/* empty slots read as BELT, not as circles — a conveyor is slats, and the ring
   the first pass used made the board look like a bubble sheet */
.kt-cell i.slat{position:absolute;inset:0;z-index:0;opacity:.38;
  background:repeating-linear-gradient(90deg,
    rgba(255,255,255,.07) 0 14%,rgba(0,0,0,.16) 14% 28%);
  animation:kt-roll 2.6s linear infinite}
@keyframes kt-roll{to{background-position-x:-28%}}
.kt-cell.filled i.slat{opacity:.12}
.kt-cell.filled::after{display:none}
.kt-cell.filled::before{opacity:.28}
.kt-cell.filled{border-color:rgba(255,255,255,.06);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.04);background:#0d1128}
.kt-cell.arm{box-shadow:inset 0 0 0 2px var(--cyan),0 0 24px rgba(78,230,255,.8)}
@media (prefers-reduced-motion:reduce){
  .kt-cell::before,.kt-cell::after,.kt-cell i.slat{animation:none}
}

.kt-lane{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:7}
.kt-fly{position:absolute;background-size:contain;background-repeat:no-repeat;
  background-position:center;filter:drop-shadow(0 6px 10px rgba(0,0,0,.75))}
.kt-fly.miss{opacity:.96}
.kt-plate{position:absolute;inset:-6%;background-size:contain;background-repeat:no-repeat;
  background-position:center;opacity:0;z-index:2;
  filter:drop-shadow(0 4px 6px rgba(0,0,0,.7))}
.kt-plate.in{animation:kt-ride .6s cubic-bezier(.16,.9,.28,1) forwards}
@keyframes kt-ride{
  0%{opacity:0;transform:translateX(620%) rotate(10deg) scale(.92)}
  20%{opacity:1}
  74%{transform:translateX(-8%) rotate(-4deg) scale(1.04)}
  88%{transform:translateX(3%) rotate(1.5deg) scale(.99)}
  100%{opacity:1;transform:translateX(0) rotate(0) scale(1)}}

/* lock impact: a light FLARE and a spark spray, not an expanding outline */
.kt-pop{position:absolute;inset:-45%;background-size:contain;background-repeat:no-repeat;
  background-position:center;opacity:0;mix-blend-mode:screen;pointer-events:none;z-index:4}
.kt-pop.hit{animation:kt-pop .62s ease-out}
@keyframes kt-pop{0%{opacity:0;transform:scale(.3) rotate(0)}
  22%{opacity:1;transform:scale(.85) rotate(8deg)}
  100%{opacity:0;transform:scale(1.35) rotate(20deg)}}
.kt-glint{position:absolute;inset:0;opacity:0;pointer-events:none;z-index:5;
  background:linear-gradient(115deg,transparent 38%,rgba(255,255,255,.85) 50%,transparent 62%)}
.kt-glint.hit{animation:kt-glint .55s ease-out}
@keyframes kt-glint{0%{opacity:0;transform:translateX(-90%)}
  35%{opacity:.9}100%{opacity:0;transform:translateX(90%)}}

.kt-val{position:absolute;left:50%;bottom:2%;transform:translateX(-50%) scale(.5);
  z-index:6;color:#fff;
  font-size:clamp(7px,1.45vmin,16px);white-space:nowrap;opacity:0;
  text-shadow:0 2px 0 rgba(0,0,0,.85),0 0 10px rgba(0,0,0,.9),0 0 16px rgba(255,176,0,.55)}
.kt-val.show{animation:kt-valin .34s .18s cubic-bezier(.2,1.7,.4,1) forwards}
@keyframes kt-valin{to{opacity:1;transform:translateX(-50%) scale(1)}}
.kt-val.jp{color:#fff;text-shadow:0 2px 0 rgba(0,0,0,.85),0 0 14px var(--pink)}
.kt-cell.boost{animation:kt-boost .55s}
@keyframes kt-boost{45%{transform:scale(1.14);filter:brightness(1.9) saturate(1.5)}}

/* ---- readouts on plaque art ------------------------------------------- */
.kt-hud{display:flex;gap:1vmin;width:min(62vw,66vmin)}
.kt-box{flex:1;position:relative;padding:.6vmin;text-align:center}
.kt-box b{display:block;font-size:clamp(17px,3.1vmin,34px);line-height:1}
.kt-box span{display:block;margin-top:.3vmin;font-size:clamp(6px,1.05vmin,11px);
  letter-spacing:.18em;color:#ffd75ec0;text-transform:uppercase}
#kt-rs{color:var(--cyan);text-shadow:0 0 14px var(--cyan)}
#kt-tot{color:var(--gold);text-shadow:0 0 14px rgba(255,176,0,.95)}
#kt-rs.reset{animation:kt-reset .7s}
@keyframes kt-reset{0%{transform:scale(1)}30%{transform:scale(1.6);filter:brightness(2.2)}
  100%{transform:scale(1)}}
#kt-rs.tick{animation:kt-tick .42s}
@keyframes kt-tick{25%{transform:translateY(-20%) scale(1.18)}62%{transform:translateY(0) scale(.93)}}

.kt-fill{width:min(62vw,66vmin)}
.kt-fillbar{height:1.2vmin;border-radius:1vmin;overflow:hidden;background:rgba(0,0,0,.55);
  box-shadow:inset 0 2px 5px rgba(0,0,0,.7)}
.kt-fillbar i{display:block;height:100%;width:0;border-radius:1vmin;
  background:linear-gradient(90deg,var(--cyan),var(--pink),var(--gold));
  box-shadow:0 0 14px rgba(255,45,155,.9);transition:width .55s cubic-bezier(.2,.9,.3,1)}
.kt-filllab{display:flex;justify-content:space-between;margin-top:.35vmin;
  font-size:clamp(6px,1.1vmin,12px);letter-spacing:.14em;color:#ffd75eb0;text-transform:uppercase}

/* ---- cleaver moment ---------------------------------------------------- */
.kt-cleaver{position:fixed;left:50%;top:46%;width:44vmin;height:44vmin;
  background-size:contain;background-repeat:no-repeat;background-position:center;
  transform:translate(-50%,-50%) scale(.15) rotate(-38deg);opacity:0;z-index:9100;
  pointer-events:none;filter:drop-shadow(0 0 26px rgba(78,230,255,.85))}
.kt-cleaver.hit{animation:kt-chop 1.05s cubic-bezier(.15,1.4,.35,1) forwards}
@keyframes kt-chop{0%{opacity:0;transform:translate(-50%,-50%) scale(.15) rotate(-38deg)}
  30%{opacity:1;transform:translate(-50%,-50%) scale(1.12) rotate(6deg)}
  62%{opacity:1;transform:translate(-50%,-50%) scale(1) rotate(0)}
  100%{opacity:0;transform:translate(-50%,-50%) scale(1.45) rotate(0)}}
.kt-multtag{position:fixed;left:50%;top:46%;transform:translate(-50%,-50%) scale(.3);
  font-size:clamp(34px,10vmin,110px);color:#fff;z-index:9110;opacity:0;pointer-events:none;
  text-shadow:0 0 22px var(--cyan),0 0 60px var(--cyan),0 5px 0 rgba(0,0,0,.45)}
.kt-multtag.hit{animation:kt-mult 1.1s cubic-bezier(.2,1.5,.4,1) forwards}
@keyframes kt-mult{0%{opacity:0;transform:translate(-50%,-50%) scale(.3)}
  38%{opacity:1;transform:translate(-50%,-50%) scale(1.18)}
  80%{opacity:1;transform:translate(-50%,-50%) scale(1)}
  100%{opacity:0;transform:translate(-50%,-50%) scale(1.25)}}
.kt-flash{position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:9050}
.kt-flash.hit{animation:kt-fl .45s forwards}
@keyframes kt-fl{0%{opacity:.85}100%{opacity:0}}
.kt-burst{position:fixed;left:50%;top:46%;width:80vmin;height:80vmin;
  transform:translate(-50%,-50%) scale(.4);background-size:contain;background-repeat:no-repeat;
  background-position:center;opacity:0;mix-blend-mode:screen;z-index:9090;pointer-events:none}
.kt-burst.hit{animation:kt-bu .9s ease-out forwards}
@keyframes kt-bu{0%{opacity:1;transform:translate(-50%,-50%) scale(.4)}
  100%{opacity:0;transform:translate(-50%,-50%) scale(1.6)}}
.kt-shake{animation:kt-sh .5s}
@keyframes kt-sh{10%{transform:translate(-1.1%,.6%)}25%{transform:translate(.9%,-.8%)}
  40%{transform:translate(-.7%,-.4%)}60%{transform:translate(.5%,.6%)}
  80%{transform:translate(-.3%,.2%)}100%{transform:translate(0,0)}}

.kt-end{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:1vmin;background:rgba(3,4,14,.92);backdrop-filter:blur(6px);
  z-index:9200;opacity:0;transition:opacity .45s}
.kt-end.on{opacity:1}
.kt-end h2{margin:0;font-size:clamp(11px,1.9vmin,19px);letter-spacing:.26em;color:#ffd75ec0;
  text-transform:uppercase}
.kt-end b{font-size:clamp(44px,13vmin,140px);color:var(--gold);line-height:1;
  text-shadow:0 0 30px rgba(255,176,0,.95),0 0 90px rgba(255,106,0,.8)}
.kt-hint{color:#ffffff70;font-size:clamp(8px,1.25vmin,13px);letter-spacing:.14em}
`;

function injectCss(): void {
  if (document.getElementById('kt-css')) return;
  const s = document.createElement('style');
  s.id = 'kt-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

/**
 * What the bonus needs from the running game to show the REAL mascot: a way to
 * park her on the left at a given height, and a way to put her back. The game
 * passes this in; nothing here reaches into the game itself, so the feature
 * still stands alone (and falls back to a still frame without it).
 */
export interface KaitenHost {
  /** Stand the mascot at a screen position, sized to `height` px. */
  placeRon(x: number, y: number, height: number): void;
  /** Hide the game board (and anything else) that would show through. */
  setGameVisible(visible: boolean): void;
  /** Play one of her reactions, e.g. on a cleaver or the final total. */
  reactRon(mood: 'win' | 'bigwin' | 'loss' | 'alert'): void;
  /** Restore whatever the game's own layout wants. */
  restore(): void;
}

export class KaitenView {
  private root!: HTMLDivElement;
  private back!: HTMLDivElement;
  private stage!: HTMLElement;
  private cells: HTMLDivElement[] = [];
  private respinsEl!: HTMLElement;
  private totalEl!: HTMLElement;
  private fillEl!: HTMLElement;
  private fillLab!: HTMLElement;
  private locked = new Map<number, Cell>();
  private mult = 1;
  private host: KaitenHost | null = null;
  private onResize = (): void => this.placeRon();

  mount(host?: KaitenHost): void {
    injectCss();
    document.getElementById('loader')?.remove();
    this.host = host ?? null;
    document.body.classList.add('kt-on');

    // backdrop first, as its own layer — the game canvas is raised between this
    // and the stage so the live mascot renders inside the scene
    const b = (this.back = document.createElement('div'));
    b.className = 'kt-back';
    b.innerHTML = `
      <div class="kt-bg" style="background-image:url('${A}/bg_kaiten_l.png')"></div>
      <div class="kt-wash"></div>
      <div class="kt-rays" id="kt-rays" style="background-image:url('${A}/rays.webp')"></div>
      <div class="kt-vig"></div>`;
    document.body.appendChild(b);

    const r = (this.root = document.createElement('div'));
    r.className = 'kt-root';
    r.innerHTML = `
      ${host ? '' : '<div class="kt-ron still"></div>'}
      <div class="kt-stage" id="kt-stage">
        <div class="kt-jp" id="kt-jp"></div>
        <div class="kt-board">
          <div class="kt-grid" id="kt-grid"></div>
          <div class="kt-lane" id="kt-lane"></div>
        </div>
        <div class="kt-hud">
          <div class="kt-box">
            <b id="kt-rs">${START_RESPINS}</b><span>Respins left</span></div>
          <div class="kt-box">
            <b id="kt-tot">0x</b><span>Collected</span></div>
        </div>
        <div class="kt-fill">
          <div class="kt-fillbar"><i id="kt-fillbar"></i></div>
          <div class="kt-filllab"><span id="kt-filllab">0 / ${CELLS}</span><span></span></div>
        </div>
      </div>`;
    document.body.appendChild(r);
    this.stage = r.querySelector('#kt-stage') as HTMLElement;

    (r.querySelector('#kt-jp') as HTMLElement).innerHTML = JP.map(
      (j) =>
        `<div class="kt-jpi" data-jp="${j.key}">
           <img src="${A}/${j.art}.webp" alt=""><div><u>${j.label}</u><b>${fmt(j.value)}x</b></div></div>`,
    ).join('');

    const grid = r.querySelector('#kt-grid') as HTMLDivElement;
    for (let i = 0; i < CELLS; i++) {
      const c = document.createElement('div');
      c.className = 'kt-cell';
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      c.style.setProperty('--kt-wave-delay', `${(col * 0.11 + row * 0.07).toFixed(2)}s`);
      c.innerHTML =
        `<i class="slat"></i><div class="kt-plate"></div>` +
        `<div class="kt-pop" style="background-image:url('${A}/sparks.webp')"></div>` +
        `<div class="kt-glint"></div>` +
        `<div class="kt-val"></div>`;
      grid.appendChild(c);
      this.cells.push(c);
    }
    this.respinsEl = r.querySelector('#kt-rs') as HTMLElement;
    this.totalEl = r.querySelector('#kt-tot') as HTMLElement;
    this.fillEl = r.querySelector('#kt-fillbar') as HTMLElement;
    this.fillLab = r.querySelector('#kt-filllab') as HTMLElement;
    // hide the board and stand her on the left, then keep her there on resize
    this.host?.setGameVisible(false);
    this.placeRon();
    window.addEventListener('resize', this.onResize);
    requestAnimationFrame(() => {
      r.classList.add('on');
      this.back.classList.add('on');
    });
  }

  /**
   * Stand the real mascot in the left margin the stage reserves for her
   * (`padding-left:34vmin`). Her x is the centre of that band and her y is the
   * screen bottom, matching how the base game grounds her. Height is tied to
   * the same 88vmin the CSS still used, so she reads at the same size.
   */
  private placeRon(): void {
    if (!this.host) return;
    const vmin = Math.min(window.innerWidth, window.innerHeight);
    // portrait has no room for a side band — the stage drops its left padding,
    // so put her behind the board rather than squeezing her off screen
    const portrait = window.innerWidth <= window.innerHeight;
    // Match the base game's proven display height. The previous 88vmin target
    // enlarged the underlying 522px character art far more than the base game
    // and made the live animation look soft specifically during Kaiten.
    const h = Math.min(window.innerHeight * 0.72, 720) * 0.9;
    const x = portrait ? window.innerWidth / 2 : vmin * 0.17;
    this.host.placeRon(x, window.innerHeight, h);
  }

  private total(): number {
    let t = 0;
    for (const c of this.locked.values()) t += c.value;
    return t * this.mult;
  }

  private paintTotal(): void {
    this.totalEl.textContent = fmt(this.total()) + 'x';
    const n = this.locked.size;
    this.fillEl.style.width = (n / CELLS) * 100 + '%';
    this.fillLab.textContent = `${n} / ${CELLS}`;
  }

  private lockOne(tile: number, cell: Cell, instant = false): void {
    const el = this.cells[tile];
    if (!el || this.locked.has(tile)) return;
    this.locked.set(tile, cell);
    el.classList.add('filled');
    const plate = el.querySelector('.kt-plate') as HTMLElement;
    const val = el.querySelector('.kt-val') as HTMLElement;
    plate.style.backgroundImage = `url('${A}/${cell.art}.webp')`;
    if (instant) plate.style.opacity = '1';
    else plate.classList.add('in');
    val.textContent = cell.label ?? fmt(cell.value) + 'x';
    if (cell.label) {
      val.classList.add('jp');
      this.root.querySelector(`.kt-jpi[data-jp="${cell.label.toLowerCase()}"]`)?.classList.add('won');
    }
    val.classList.add('show');
    // impact lands as the plate settles, not as it starts moving
    const bang = () => {
      (el.querySelector('.kt-pop') as HTMLElement).classList.add('hit');
      (el.querySelector('.kt-glint') as HTMLElement).classList.add('hit');
    };
    if (instant) bang();
    else setTimeout(bang, 430);
  }


  /**
   * THE NEAR-MISS. This is the whole reason a hold-and-win feels like anything:
   * a plate rides the belt across the board and you do not know until it stops
   * whether it drops into a slot or runs off the end. Landing plates directly
   * in their cell — which is what this did before — throws that away and turns
   * the feature into a list of results.
   *
   * A HIT decelerates hard into its slot. A MISS travels the full width, but
   * HESITATES over an empty slot on the way (the slow segment in the middle of
   * the keyframes) before speeding up and running off. That hesitation is the
   * tease, and it is the difference between tension and animation.
   */
  private flyEl(row: number, art: string): HTMLElement {
    const grid = this.root.querySelector('#kt-grid') as HTMLElement;
    const lane = this.root.querySelector('#kt-lane') as HTMLElement;
    const g = grid.getBoundingClientRect();
    const c = this.cells[row * COLS].getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'kt-fly';
    fly.style.width = c.width * 1.12 + 'px';
    fly.style.height = c.height * 1.12 + 'px';
    fly.style.top = c.top - g.top - c.height * 0.06 + 'px';
    fly.style.left = '0px';
    fly.style.backgroundImage = `url('${A}/${art}.webp')`;
    lane.appendChild(fly);
    return fly;
  }

  private async travelHit(tile: number, cell: Cell): Promise<void> {
    const grid = this.root.querySelector('#kt-grid') as HTMLElement;
    const g = grid.getBoundingClientRect();
    const t = this.cells[tile].getBoundingClientRect();
    const row = Math.floor(tile / COLS);
    const fly = this.flyEl(row, cell.art);
    const startX = g.width + t.width;
    const endX = t.left - g.left - t.width * 0.06;
    this.cells[tile].classList.add('arm');
    await fly.animate(
      [
        { transform: `translateX(${startX}px) rotate(7deg)` },
        { transform: `translateX(${endX + t.width * 0.55}px) rotate(2deg)`, offset: 0.72 },
        { transform: `translateX(${endX - t.width * 0.06}px) rotate(-3deg)`, offset: 0.9 },
        { transform: `translateX(${endX}px) rotate(0deg)` },
      ],
      { duration: 900, easing: 'cubic-bezier(.17,.75,.24,1)', fill: 'forwards' },
    ).finished;
    fly.remove();
    this.cells[tile].classList.remove('arm');
    this.lockOne(tile, cell, true);
  }

  private async travelMiss(): Promise<void> {
    const grid = this.root.querySelector('#kt-grid') as HTMLElement;
    const g = grid.getBoundingClientRect();
    // pick a row that still has an empty slot, so the tease is believable
    const rows = [...new Set(
      Array.from({ length: CELLS }, (_, i) => i).filter((i) => !this.locked.has(i)).map((i) => Math.floor(i / COLS)),
    )];
    if (!rows.length) return;
    const row = rows[Math.floor(Math.random() * rows.length)];
    const art = pickPlate().art;
    const fly = this.flyEl(row, art);
    fly.classList.add('miss');
    const w = fly.getBoundingClientRect().width;
    await fly.animate(
      [
        { transform: `translateX(${g.width + w}px) rotate(7deg)`, opacity: 1 },
        // hesitates around the middle of the belt — the tease
        { transform: `translateX(${g.width * 0.52}px) rotate(2deg)`, opacity: 1, offset: 0.45 },
        { transform: `translateX(${g.width * 0.42}px) rotate(1deg)`, opacity: 1, offset: 0.62 },
        { transform: `translateX(${-w}px) rotate(-8deg)`, opacity: 0.35 },
      ],
      { duration: 1250, easing: 'cubic-bezier(.3,.05,.5,.95)', fill: 'forwards' },
    ).finished;
    fly.remove();
  }

  private repaintValues(): void {
    for (const [tile, cell] of this.locked) {
      const el = this.cells[tile];
      const val = el.querySelector('.kt-val') as HTMLElement;
      if (!cell.label) val.textContent = fmt(cell.value * this.mult) + 'x';
      el.classList.remove('boost');
      void el.offsetWidth;
      el.classList.add('boost');
    }
  }

  /**
   * Play the kaiten* slice of a book. Only kaiten events are consumed; anything
   * else in the list is ignored, so the caller can hand over the whole book.
   *
   * The book is the authority on every number. Where the presentation needs a
   * choice the math has no opinion about — WHICH row a missed plate rides down
   * — the view picks, because that is staging, not outcome.
   */
  async play(events: BookEvent[], opts: { fast?: boolean } = {}): Promise<void> {
    const beat = (ms: number) => sleep(opts.fast ? Math.min(ms, 90) : ms);
    for (const raw of events) {
      const e = raw as BookEvent;
      if (e.type === 'kaitenStart' || e.type === 'kaitenLock') {
        const locks = (e as EvKaitenStart | EvKaitenLock).locks;
        if (e.type === 'kaitenStart') {
          const s = e as EvKaitenStart;
          this.respinsEl.textContent = String(s.respins);
        }
        for (const l of locks) {
          await this.travelHit(l.tile, cellOf(l));
          this.paintTotal();
          await beat(280);
        }
        // a jackpot plate is worth a bigger reaction than a 0.4x white one
        if (e.type === 'kaitenLock') {
          this.host?.reactRon(locks.some((l) => l.jackpot) ? 'bigwin' : 'win');
        }
        await beat(520);
      } else if (e.type === 'kaitenRespin') {
        const r = e as EvKaitenRespin;
        // a respin that COST one is a plate that ran off the end — show the miss
        if (!r.reset) await this.travelMiss();
        // she plays the near-miss too: tense on the last respin, flat otherwise
        if (!r.reset) this.host?.reactRon(r.left === 1 ? 'alert' : 'loss');
        this.respinsEl.textContent = String(r.left);
        const cls = r.reset ? 'reset' : 'tick';
        this.respinsEl.classList.remove('reset', 'tick');
        void this.respinsEl.offsetWidth;
        this.respinsEl.classList.add(cls);
        await beat(r.left === 0 ? 900 : 520);
      } else if (e.type === 'kaitenCleaver') {
        await this.cleaver((e as EvKaitenCleaver).mult, (e as EvKaitenCleaver).totalMult);
      } else if (e.type === 'kaitenEnd') {
        const k = e as EvKaitenEnd;
        await beat(800);
        await this.finish(k.totalWin, k.grand);
      }
    }
  }

  /**
   * `totalMult` is the book's running product AFTER this cleaver. Taking it from
   * the book rather than multiplying locally means the displayed values can
   * never drift from the paid total, even if a book is resumed mid-bonus.
   */
  private async cleaver(mult: number, totalMult?: number): Promise<void> {
    const flash = document.createElement('div');
    flash.className = 'kt-flash';
    const burst = document.createElement('div');
    burst.className = 'kt-burst';
    burst.style.backgroundImage = `url('${A}/sparks.webp')`;
    const blade = document.createElement('div');
    blade.className = 'kt-cleaver';
    blade.style.backgroundImage = `url('${A}/cleaver_mult.webp')`;
    const tag = document.createElement('div');
    tag.className = 'kt-multtag';
    tag.textContent = `x${mult}`;
    document.body.append(flash, burst, blade, tag);
    requestAnimationFrame(() => {
      blade.classList.add('hit');
      tag.classList.add('hit');
    });
    await sleep(420);
    flash.classList.add('hit');
    burst.classList.add('hit');
    this.stage.classList.remove('kt-shake');
    void this.stage.offsetWidth;
    this.stage.classList.add('kt-shake');
    this.mult = totalMult ?? this.mult * mult;
    this.host?.reactRon('bigwin');
    this.repaintValues();
    this.paintTotal();
    await sleep(900);
    [flash, burst, blade, tag].forEach((n) => n.remove());
  }

  /**
   * The end card: count the total up, then wait to be dismissed.
   *
   * TWO RULES, both learned by getting them wrong:
   *  1. The dismiss listener is attached BEFORE the count-up, not after it.
   *     Attaching it afterwards silently swallows any tap during those 1.5s —
   *     the player clicks, nothing happens, and the card looks frozen.
   *     An early tap now SKIPS to the final number instead of being lost.
   *  2. It auto-advances. A card that waits forever for a click stalls autoplay
   *     and leaves the round open, which is exactly how a bonus ends up looking
   *     hung. Every other card in this game (see cards.ts `autoMs`) does this.
   */
  private async finish(totalX: number, grand: boolean): Promise<void> {
    if (grand) (this.back.querySelector('#kt-rays') as HTMLElement).style.opacity = '.6';
    this.host?.reactRon(grand || totalX >= 10000 ? 'bigwin' : totalX > 0 ? 'win' : 'loss');
    const end = document.createElement('div');
    end.className = 'kt-end';
    end.innerHTML = `<b id="kt-count">0x</b>`;
    document.body.appendChild(end);
    requestAnimationFrame(() => end.classList.add('on'));
    const out = end.querySelector('#kt-count') as HTMLElement;

    let dismissed = false;
    const dismissal = new Promise<void>((res) => {
      end.addEventListener(
        'click',
        () => {
          dismissed = true;
          res();
        },
        { once: true },
      );
    });

    const t0 = performance.now();
    await new Promise<void>((res) => {
      const step = () => {
        // a tap mid-count jumps straight to the total rather than being ignored
        const k = dismissed ? 1 : Math.min(1, (performance.now() - t0) / 1500);
        out.textContent = fmt(totalX * (1 - Math.pow(1 - k, 3))) + 'x';
        if (k < 1) requestAnimationFrame(step);
        else res();
      };
      requestAnimationFrame(step);
    });
    out.textContent = fmt(totalX) + 'x';

    if (!dismissed) {
      await Promise.race([dismissal, sleep(6000)]);
    }
    end.remove();
    this.unmount();
  }

  unmount(): void {
    window.removeEventListener('resize', this.onResize);
    document.body.classList.remove('kt-on');
    this.root?.remove();
    this.back?.remove();
    // hand the mascot and the board back to the game's own layout
    this.host?.setGameVisible(true);
    this.host?.restore();
    this.host = null;
  }
}


// ---------------------------------------------------------------------------
// MOCK BOOK GENERATOR — the demo-wallet stand-in, exactly like src/mock/bookgen
// is for the base game. It emits the SAME kaitenEvents the math will, so the
// view has no idea which one it is playing. It is used when there is no RGS
// (local dev) and by `?kaiten=demo` for art review. A real round on Stake goes
// through the RGS and never reaches this code.
//
// TUNED BY MEASUREMENT, not by feel: tools/qa-kaiten-books.ts simulates 3000
// bought rounds and reports the mean. At the constants below that lands near
// 88% of the 100x buy-in — deliberately in the right neighbourhood of the
// 96.65% target so the feature FEELS approximately right while playing, without
// pretending to be the tuned article. The real distribution is the optimizer's
// output, and none of these numbers survive into the shipped math.
// ---------------------------------------------------------------------------

/** Plate frequency: cheap plates common, jade vanishingly rare. */
const PLATE_W = [22, 20, 18, 14, 10, 7.5, 4.5, 2.6, 1.4, 0.7, 0.32];

function pickPlate(): KaitenCell {
  let r = Math.random() * PLATE_W.reduce((a, b) => a + b, 0);
  for (let i = 0; i < PLATE_W.length; i++) {
    r -= PLATE_W[i];
    if (r <= 0) return { tile: -1, ...PLATES[i] };
  }
  return { tile: -1, ...PLATES[0] };
}

const freeTiles = (used: Set<number>) =>
  Array.from({ length: CELLS }, (_, i) => i).filter((i) => !used.has(i));

function take(pool: number[], n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n && pool.length; i++) {
    out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return out;
}

/**
 * Build one complete Kaiten round as book events. Amounts are hundredths of bet.
 * `totalWin` is computed from what actually locked, so the events and the payout
 * can never disagree — the same invariant the real math has to hold.
 *
 * `startIndex` lets the segment be appended to a round that already has events
 * (a natural trigger), since book indices must run unbroken across the round.
 */
export function mockKaitenEvents(startIndex = 0): BookEvent[] {
  const ev: BookEvent[] = [];
  let idx = startIndex;
  const push = (e: Omit<BookEvent, 'index'>): void => {
    ev.push({ ...(e as object), index: idx++ } as BookEvent);
  };

  const used = new Set<number>();
  const landed: KaitenCell[] = [];
  const seed = take(freeTiles(used), 6 + (Math.random() < 0.15 ? 1 : 0));
  seed.forEach((t) => used.add(t));
  const startLocks: KaitenCell[] = seed.map((t) => ({ ...pickPlate(), tile: t }));
  landed.push(...startLocks);
  push({ type: 'kaitenStart', locks: startLocks, respins: START_RESPINS, cells: CELLS } as EvKaitenStart);

  let respins = START_RESPINS;
  let totalMult = 1;
  while (respins > 0 && used.size < CELLS) {
    // THE LOCK RATE MUST FALL AS THE BOARD FILLS, or the bonus never ends:
    // respins reset on every lock, so a flat rate is a loop that only stops on
    // a run of bad luck — which is why an earlier pass filled all 36 (and paid
    // the Grand) in 10% of rounds. Scaling by the empty fraction is also what
    // the real mechanic does: plates land in empty slots, and there are fewer
    // of those every time one locks.
    const empty = CELLS - used.size;
    const pHit = 0.56 * (empty / CELLS);
    const hits = Math.random() < pHit ? 1 + (Math.random() < 0.12 ? 1 : 0) : 0;
    if (hits) {
      const tiles = take(freeTiles(used), hits);
      const locks: KaitenCell[] = tiles.map((t) => {
        used.add(t);
        // a jackpot plate occasionally lands instead of a price plate
        if (Math.random() < 0.028) {
          const roll = Math.random();
          const j = JP[roll < 0.72 ? 0 : roll < 0.94 ? 1 : 2];
          return { tile: t, art: j.art, value: j.value, jackpot: j.key as 'mini' | 'minor' | 'major' };
        }
        return { ...pickPlate(), tile: t };
      });
      landed.push(...locks);
      push({ type: 'kaitenLock', locks } as EvKaitenLock);
      respins = START_RESPINS;
      push({ type: 'kaitenRespin', left: respins, reset: true } as EvKaitenRespin);
    } else if (Math.random() < 0.07 && totalMult < 10) {
      const roll = Math.random();
      const m = roll < 0.66 ? 2 : roll < 0.89 ? 3 : roll < 0.985 ? 5 : 10;
      totalMult *= m;
      push({ type: 'kaitenCleaver', mult: m, totalMult } as EvKaitenCleaver);
    } else {
      respins -= 1;
      push({ type: 'kaitenRespin', left: respins, reset: false } as EvKaitenRespin);
    }
  }

  const grand = used.size >= CELLS;
  const sum = landed.reduce((a, c) => a + c.value, 0);
  const grandValue = KAITEN_JACKPOTS.find((j) => j.key === 'grand')?.value ?? 500000;
  const totalWin = grand ? grandValue : sum * totalMult;
  push({
    type: 'kaitenEnd',
    totalWin,
    grand,
    filled: used.size,
    totalMult,
  } as EvKaitenEnd);
  return ev;
}

/** Dev entry point for art review only: `?kaiten=demo`. */
export async function runDemo(): Promise<void> {
  const v = new KaitenView();
  v.mount();
  await sleep(300);
  await v.play(mockKaitenEvents());
}
