/**
 * Info / paytable modal content (design doc §13). Natural English; every
 * string passes through the social sweep after render. Pays are rendered
 * dynamically in the current bet's currency so the table always matches.
 */
import { MODES, PAYTABLE, SYMBOL_NAMES, SymbolId, TAG_BANDS } from './books';
import { moneyBal } from './currency';
import { sweepDom } from './social';

const PAGES: Array<{ id: string; title: string }> = [
  { id: 'how', title: 'Play' },
  { id: 'pays', title: 'Pays' },
  // Stake approval: the info must show an example of a WINNING and a LOSING
  // combination (they raised this on a sibling game's review).
  { id: 'examples', title: 'Examples' },
  { id: 'signals', title: 'Heat' },
  { id: 'bigdig', title: 'Big Slice' },
  { id: 'modes', title: 'Bonuses' },
  { id: 'rtp', title: 'RTP' },
  { id: 'ui', title: 'Controls' },
  { id: 'legal', title: 'Legal' },
];

function payRows(bet: number): string {
  const order: SymbolId[] = ['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4'];
  return order
    .map((s) => {
      const [a, b, c] = PAYTABLE[s as keyof typeof PAYTABLE];
      const f = (cents: number) => moneyBal((cents / 100) * bet);
      return `<tr><td><img class="pay-sym" src="assets/symbols/${s}.webp" alt=""> ${SYMBOL_NAMES[s]}</td><td>8–9: ${f(a)}</td><td>10–11: ${f(b)}</td><td>12+: ${f(c)}</td></tr>`;
    })
    .join('');
}

export function renderInfo(bet: number): void {
  const tabs = document.getElementById('info-tabs')!;
  const body = document.getElementById('info-body')!;
  // ONE SCROLLING BOX (owner call). The tab strip is gone — every section is
  // rendered at once and the body scrolls through them, so nothing is hidden
  // behind a control the player has to discover. The strip is emptied rather
  // than deleted: `#info-tabs` is still in index.html and still gets swept.
  tabs.innerHTML = '';

  body.innerHTML = `
  <div class="info-page active" data-page="how">
    <h3>Work the Counter</h3>
    <p>Neon back-alley. Fresh catch. Work a 6×6 counter — a nick flips one tile, a clean cut opens a whole run.</p>
    <h3>Wins</h3>
    <p><b>8+ matching plates anywhere pay.</b> Scored after every cut.</p>
    <h3>Cut Deeper</h3>
    <p>Each win clears its plates and cuts one layer down — Top Cut, Belly, Toro. Deeper = richer, more tags.</p>
    <h3>Bad Fugu</h3>
    <p>Cut into a Bad Fugu and the service ends — it pays nothing. A counter that goes cold ends it too.</p>
    <h3>Retrigger</h3>
    <p>In a bonus service, a fresh counter revealing 3+ Golden Bentos awards +3 cuts (22 cuts max).</p>
  </div>
  <div class="info-page" data-page="pays">
    <h3>Plate Pays (play ${moneyBal(bet)})</h3>
    <table><tr><th>Plate</th><th colspan="3">Count → Win</th></tr>${payRows(bet)}</table>
    <h3>Golden Bento (Scatter)</h3>
    <p><img class="pay-sym" src="assets/symbols/SC.webp" alt=""> 3 = trigger + ${moneyBal(2 * bet)} · 4 = + ${moneyBal(5 * bet)} · 5+ = + ${moneyBal(10 * bet)}</p>
    <h3>Bad Fugu</h3>
    <p><img class="pay-sym" src="assets/symbols/PP.webp" alt=""> Pays nothing — ends the service.</p>
  </div>
  <div class="info-page" data-page="signals">
    <h3>Heat Tags</h3>
    <p>Tags surface on tiles and add into the Heat Meter.</p>
    <table>
      <tr><th>Band</th><th>Values</th></tr>
      <tr><td>Bronze</td><td>${TAG_BANDS[1].map((v) => `x${v}`).join(' · ')}</td></tr>
      <tr><td>Silver</td><td>${TAG_BANDS[2].map((v) => `x${v}`).join(' · ')}</td></tr>
      <tr><td>Gold</td><td>${TAG_BANDS[3].map((v) => `x${v}`).join(' · ')}</td></tr>
    </table>
    <p>Midnight Service doubles every tag.</p>
    <h3>Heat Meter</h3>
    <p>Starts at x1, and <b>every surfaced tag ADDS its value</b> — x1 plus an x2 tag reads HEAT x3. <b>Every win multiplies through it.</b> Carries across layers and all Big Slice cuts; resets each round.</p>
    <p>A fresh counter can carry Heat too: tiles opened by CUT DEEPER, and each new Big Slice counter, may surface extra tags the moment they land — the game flashes <i>FRESH STOCK — HEAT +N</i> as the meter climbs.</p>
    <h3>Fresh Catch</h3>
    <p><b>Fresh Catch bonus only:</b> a guaranteed random hit each cut — the meter doubles.</p>
    <h3>Reading a win</h3>
    <p><i>12× Nigiri 25.0x × HEAT x27 = 675.0x</i></p>
  </div>
  <div class="info-page" data-page="examples">
    <h3>A winning cut</h3>
    <p><img class="pay-sym" src="assets/symbols/H2.webp" alt=""> <b>8 or more of the same plate</b> anywhere on the counter pay — they do not need to touch.</p>
    <p class="ex-good"><b>WIN.</b> 9× Tuna Nigiri surfaced → 9 is 8 or more, so it pays. 9× Tuna Nigiri ${(PAYTABLE.H2[0] / 100).toFixed(1)}x × HEAT x4 (x1 + an x3 tag) = ${((PAYTABLE.H2[0] / 100) * 4).toFixed(1)}x your play.</p>
    <h3>A losing cut</h3>
    <p class="ex-bad"><b>NO WIN.</b> 7× Tuna Nigiri surfaced → 7 is under 8, so it pays nothing, no matter how high the Heat Meter is.</p>
    <p class="ex-bad"><b>NO WIN.</b> The cut hits a <img class="pay-sym" src="assets/symbols/PP.webp" alt=""> <b>Bad Fugu</b> → service ends there and pays nothing.</p>
    <p class="ex-bad"><b>NO WIN.</b> The counter goes cold before 8 of anything surfaces → service ends and pays nothing.</p>
    <p>Counts are per plate — 5× Octopus and 5× Tamago is still no win. Only 8+ of the <i>same</i> plate pays.</p>
  </div>
  <div class="info-page" data-page="bigdig">
    <h3>The Big Slice</h3>
    <p>3+ Golden Bentos trigger it. <b>10 cuts, fresh counter each</b> — depth and Heat carry all ten.</p>
    <p>The Heat Meter keeps the base-game rule (each tag ADDS its value) and never resets between cuts. Every fresh counter can surface new tags as it lands — <i>FRESH STOCK — HEAT +N</i> — so the meter can climb at the start of a cut.</p>
    <p>A Bad Fugu ends only its own cut, never the bonus. A fresh counter revealing 3+ bentos = +3 cuts (22 max). Pays once at the end.</p>
    <h3>Midnight Service</h3>
    <p>Premium service: starts at Belly, all tags doubled, no Bad Fugu for 3 cuts.</p>
  </div>
  <div class="info-page" data-page="modes">
    <h3>Rush (+25%)</h3>
    <p>Play 25% more for double Golden Bentos.</p>
    <h3>Get Bonus</h3>
    <table>
      <tr><th>Bonus</th><th>Cost</th><th>Max win</th></tr>
      <tr><td>Fresh Catch</td><td>5x</td><td><b>500x</b></td></tr>
      <tr><td>The Big Slice</td><td>80x</td><td>15,000x</td></tr>
      <tr><td>Midnight Service</td><td>400x</td><td>15,000x</td></tr>
    </table>
    <p>Each bonus is a fixed price at your current play amount.</p>
  </div>
  <div class="info-page" data-page="rtp">
    <h3>Return to Player</h3>
    <table>
      <tr><th>Mode</th><th>Cost</th><th>RTP</th><th>Max win</th></tr>
      ${Object.values(MODES)
        // base_xl is skipped: Blade Select is hidden, so the player cannot reach
        // that mode. Listing a row nobody can play reads as a missing control.
        // The math package still publishes it — this is display only.
        .filter((m) => m.id !== 'base_xl')
        .map(
          (m) =>
            `<tr><td>${m.label}</td><td>${m.cost}x</td><td>${m.rtp}%</td><td>${m.maxWinX.toLocaleString('en-US')}x</td></tr>`,
        )
        .join('')}
    </table>
    <p>Wins cap at each mode's ceiling; the round ends there. Return is calculated over many plays.</p>
  </div>
  <div class="info-page" data-page="ui">
    <!-- no <h3>Controls</h3> here: the section heading above already says it,
         and with the tabs gone the two sat on top of each other -->
    <!-- EVERY GLYPH HERE IS THE ONE THE BAR ACTUALLY DRAWS — a <use> into the
         same sprite the control bar uses, so the depiction cannot drift from the
         button again. (It had: this table still showed btn_spin / btn_minus /
         btn_plus / get_bonus / btn_autoplay / btn_mute art files, none of which
         are on screen any more since the bar became SVG. Stake's review checks
         that unlabelled buttons are depicted accurately.)
         The stepper is the one control that changes shape by orientation, so
         both forms are shown rather than picking one and being wrong on half the
         devices. -->
    <table class="ctl-table">
      <tr><td><span class="ctl-ico ctl-disc"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-spin"></use></svg></span></td><td><b>Play</b> — start a round, or press Spacebar. While Autoplay runs, this stops it.</td></tr>
      <tr><td><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-chev-up"></use></svg><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-chev-down"></use></svg></td><td><b>Raise / lower play amount</b> — the chevrons beside the play amount. In portrait they are the big <b>+</b> and <b>−</b> either side of Play.</td></tr>
      <tr><td><svg class="ctl-ico ctl-coin" viewBox="0 0 100 100" aria-hidden="true"><use href="#ic-coin"></use></svg></td><td><b>Get Bonus</b> — open the bonus menu (Fresh Catch, The Big Slice, Midnight Service).</td></tr>
      <tr><td><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-hamburger"></use></svg></td><td><b>Menu</b> — opens everything below.</td></tr>
      <tr><td><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-autoplay"></use></svg></td><td><b>Autoplay</b> — choose a number of automatic rounds; you confirm before they run. Stop it any time with Play.</td></tr>
      <tr><td><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-turbo"></use></svg></td><td><b>Turbo</b> — faster cuts. In the menu; slashed when off.</td></tr>
      <tr><td><svg class="ctl-ico ctl-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-sound"></use></svg></td><td><b>Sound</b> — the switch at the top of the menu mutes and unmutes the audio.</td></tr>
      <tr><td><img class="ctl-ico" src="assets/ui/meter.webp" alt=""></td><td><b>Heat Meter</b> — the live multiplier, top of the screen. Every win multiplies through it.</td></tr>
    </table>
    <h3>Interrupted rounds</h3>
    <p>Disconnect? Reopen to Watch the round or Skip to the result.</p>
  </div>
  <div class="info-page" data-page="legal">
    <p class="legal" data-no-swap>Malfunction voids all wins and plays. A consistent internet connection is required. In the event of a disconnection, reload the game to finish any uncompleted rounds. The expected return is calculated over many plays. The game display is not representative of any physical device and is for illustrative purposes only. Winnings are settled according to the amount received from the Remote Game Server and not from events within the web browser. TM and © 2026 Stake Engine.</p>
  </div>`;

  // Every section is visible now, so each one needs its own heading to be
  // findable in a long scroll — that is the job the tab used to do. Titles come
  // from the same PAGES table the tabs were built from, so the two can't drift.
  for (const p of PAGES) {
    const sec = body.querySelector(`.info-page[data-page="${p.id}"]`);
    if (!sec) continue;
    sec.classList.add('active');
    const h = document.createElement('h2');
    h.className = 'info-sec';
    h.textContent = p.title;
    sec.prepend(h);
  }
  sweepDom(document.getElementById('m-info')!);
}
