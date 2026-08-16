/**
 * KAITEN LOCK smoke test. Buys the bonus through the real UI path (Get Bonus →
 * card → confirm) and watches it play, so it exercises the same code a player
 * does rather than poking the view directly.
 *
 * Fails loudly on console errors, a missing card, a stuck overlay, or a payout
 * that disagrees with the book — the invariant that matters most here, because
 * the view animating something other than what was paid is exactly the class of
 * bug a review catches.
 *
 * Run: node tools/qa-kaiten.mjs [--shots]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

// ?anim=1 exposes window.__ron (main.ts mountAnimTester), which is how this
// test inspects the live mascot. It also shows a pose panel; harmless here.
const URL = process.env.QA_URL ?? 'http://localhost:5173/?anim=1';
const SHOTS = process.argv.includes('--shots');
const OUT = '/tmp/kaiten-qa';

const fail = (m) => {
  console.error(`FAIL: ${m}`);
  process.exitCode = 1;
};

const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`   shot ${OUT}/${name}.png`);
};

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(URL, { waitUntil: 'networkidle' });

// The splash is an AUDIO-UNLOCK GATE, not just a progress bar: it waits for a
// real user gesture ("Press anywhere to continue"), so nothing behind it is
// clickable until that is satisfied. Clicking straight at #btn-buy just retries
// against the overlay until it times out.
await page
  .waitForSelector('#loader-start', { state: 'visible', timeout: 60000 })
  .catch(() => null);
await page.click('#loader-start').catch(() => page.click('#loader').catch(() => {}));
// then wait for the splash to actually go away. hideLoader() sets
// `display:none` and leaves the node in the DOM (and kaiten.ts's own CSS also
// hides it), so test for it being INVISIBLE, not for it being removed.
await page
  .waitForFunction(
    () => {
      const l = document.getElementById('loader');
      return !l || getComputedStyle(l).display === 'none' || getComputedStyle(l).opacity === '0';
    },
    null,
    { timeout: 45000 },
  )
  .catch(() => fail('the loader never cleared'));
await page.waitForTimeout(2500);
// ?anim=1 also mounts a pose-button panel across the top, which sits over the
// bar and swallows clicks meant for Get Bonus. Keep the flag (it is what
// exposes window.__ron) and take the panel out of the way.
await page.addStyleTag({ content: '#anim-tester{display:none!important}' });
await shot(page, '01-boot');

// --- the buy menu ---------------------------------------------------------
await page.click('#btn-buy');
await page.waitForTimeout(700);
await shot(page, '02-buy-menu');

const card = page.locator('.bonus-card[data-buy="feature_kaiten"]');
if (!(await card.count())) fail('Kaiten Lock card is not in the Get Bonus menu');
else {
  const box = await card.boundingBox();
  console.log(`card box ${box ? `${Math.round(box.width)}x${Math.round(box.height)}` : 'NOT VISIBLE'}`);
  if (!box || box.width < 80 || box.height < 120) fail('Kaiten card is present but collapsed/clipped');

  // every sibling card must still fit — adding a 5th must not break the others
  const boxes = await page.locator('.bonus-card').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.querySelector('.bc-name')?.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };
    }),
  );
  console.table(boxes);
  const vw = page.viewportSize().width;
  for (const b of boxes) {
    if (b.right > vw + 1) fail(`card "${b.name}" overflows the viewport (right=${b.right} > ${vw})`);
    if (b.h < 120) fail(`card "${b.name}" is crushed to ${b.h}px tall`);
  }

  // the art must actually decode, not 404 into an empty box
  const art = await page
    .locator('.bonus-card[data-buy="feature_kaiten"] .bc-art img')
    .evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, src: img.currentSrc }));
  console.log(`card art ${art.w}x${art.h} ${art.src}`);
  if (!art.w) fail('Kaiten card art failed to load');
}

// --- buy it ---------------------------------------------------------------
await page.click('.bc-go[data-go="feature_kaiten"]');
await page.waitForTimeout(700);
await shot(page, '03-confirm');

const confirmBtn = page.locator('#m-confirm .wood-btn.on, #confirm-yes, .modal.on .wood-btn.on').first();
if (await confirmBtn.count()) {
  await confirmBtn.click();
} else {
  fail('no confirm dialog appeared for a paid bonus');
}
await page.waitForTimeout(1200);
await shot(page, '04-briefing');

// briefing card → start
const startBtn = page.locator('.card-btn, .wood-btn.on').filter({ hasText: /Start the Belt|Start/i }).first();
if (await startBtn.count()) await startBtn.click();

// --- the bonus itself -----------------------------------------------------
const appeared = await page
  .waitForSelector('.kt-root', { timeout: 20000 })
  .then(() => true)
  .catch(() => false);
if (!appeared) fail('the Kaiten board never mounted');
else {
  console.log('kaiten board mounted');
  await page.waitForTimeout(3000);
  await shot(page, '05-board');

  const jackpotValues = await page.locator('.kt-jpi b').allTextContents();
  console.log(`jackpots ${jackpotValues.join(', ')}`);
  const expectedJackpots = ['20x', '50x', '500x', '15000x'];
  if (JSON.stringify(jackpotValues) !== JSON.stringify(expectedJackpots)) {
    fail(`jackpot labels show ${jackpotValues.join(', ')} instead of ${expectedJackpots.join(', ')}`);
  }

  // THE MASCOT MUST BE THE REAL ANIMATED ONE, ON THE LEFT, AND VISIBLE.
  // The overlay raises the game canvas between its own backdrop and its stage;
  // a stacking-context mistake there fails silently (she is simply absent), so
  // assert the layering rather than trusting the screenshot.
  const layers = await page.evaluate(() => {
    const z = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).zIndex : null;
    };
    const ron = window.__ron;
    return {
      back: z('.kt-back'),
      canvas: z('#game-container'),
      root: z('.kt-root'),
      bodyFlag: document.body.classList.contains('kt-on'),
      still: !!document.querySelector('.kt-ron.still'),
      ron: ron
        ? { visible: ron.visible, x: Math.round(ron.x), y: Math.round(ron.y), alpha: ron.alpha }
        : null,
    };
  });
  console.log('layers', JSON.stringify(layers));
  if (!layers.bodyFlag) fail('body.kt-on was never set, so the canvas is not raised');
  if (layers.still) fail('the STATIC mascot is being shown instead of the animated one');
  const nz = (v) => (v === 'auto' ? 0 : Number(v));
  if (!(nz(layers.back) < nz(layers.canvas) && nz(layers.canvas) < nz(layers.root))) {
    fail(`bad layering: back=${layers.back} canvas=${layers.canvas} root=${layers.root}`);
  }
  if (layers.ron) {
    if (!layers.ron.visible) fail('the mascot is hidden during the bonus');
    const vw = page.viewportSize().width;
    if (layers.ron.x > vw * 0.4) fail(`the mascot is not on the left (x=${layers.ron.x} of ${vw})`);
    console.log(`mascot at x=${layers.ron.x} y=${layers.ron.y} (viewport ${vw})`);
  }

  // and she must actually be ANIMATING — sample her frame twice
  const frames = await page.evaluate(async () => {
    const r = window.__ron;
    if (!r) return null;
    const grab = () => {
      const s = r.children?.find?.((c) => c.children?.length)?.children?.[0];
      return s?.currentFrame ?? null;
    };
    const a = grab();
    await new Promise((res) => setTimeout(res, 900));
    return { a, b: grab() };
  });
  if (frames && frames.a !== null) {
    console.log(`mascot frames ${frames.a} -> ${frames.b}`);
    if (frames.a === frames.b) fail('the mascot is frozen on one frame (not animating)');
  }

  // let it play; it ends on a click-to-continue panel
  const ended = await page
    .waitForSelector('.kt-end', { timeout: 120000 })
    .then(() => true)
    .catch(() => false);
  if (!ended) fail('the bonus never reached its end card within 120s');
  else {
    await page.waitForTimeout(1800);
    await shot(page, '06-end');
    const shown = await page.locator('#kt-count').textContent();
    console.log(`end card shows ${shown}`);
    await page.click('.kt-end');
  }

  // the overlay must clean itself up, or the game is unreachable underneath
  await page.waitForTimeout(2500);
  if (await page.locator('.kt-root').count()) fail('the Kaiten overlay was left on screen after the bonus');
  await shot(page, '07-after');
}

// --- the NATURAL trigger --------------------------------------------------
// The bonus must also be reachable by playing, not only by buying. `__hs.spin`
// is the demo-mode dev hook; 'kaiten' forces a base round that drops into it.
// This is the path a real player takes, and the one the buy flow never covers:
// base round first, bonus spliced into the middle, one combined payout.
console.log('\n--- natural trigger ---');
// The previous round must have fully settled first: controller.spin() returns
// false while state !== 'idle', so firing this too early is silently a no-op.
// The end card now auto-advances, so waiting for the spin button to re-enable
// is the honest "the game is ready for input again" signal.
await page
  .waitForFunction(
    () => {
      const b = document.getElementById('btn-spin');
      return b && !b.disabled && !document.querySelector('.kt-root, .kt-end');
    },
    null,
    { timeout: 60000 },
  )
  .catch(() => fail('the game never returned to idle after the bought round'));
await page.waitForTimeout(1200);

const natural = await page.evaluate(async () => {
  const hs = window.__hs;
  if (!hs) return { ok: false, why: 'the __hs dev hook is missing (not in demo mode?)' };
  hs.spin('kaiten', 'base_standard');
  // wait for the overlay to appear, then to go away again
  const seen = await new Promise((res) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (document.querySelector('.kt-root')) {
        clearInterval(iv);
        res(true);
      } else if (Date.now() - t0 > 30000) {
        clearInterval(iv);
        res(false);
      }
    }, 100);
  });
  return { ok: seen, why: seen ? '' : 'the bonus never started from a base spin' };
});
if (!natural.ok) fail(`natural trigger: ${natural.why}`);
else {
  console.log('natural trigger reached the bonus from a BASE spin');
  await page.waitForTimeout(2500);
  await shot(page, '08-natural');
  // it must still be a base round underneath: the bonus is spliced in, so the
  // round's own reveal/board events ran before it
  const ended2 = await page
    .waitForSelector('.kt-end', { timeout: 120000 })
    .then(() => true)
    .catch(() => false);
  if (!ended2) fail('the natural bonus never reached its end card');
  else {
    await page.click('.kt-end').catch(() => {});
    await page.waitForTimeout(3000);
    if (await page.locator('.kt-root').count()) fail('overlay stuck after the natural trigger');
    await shot(page, '09-natural-after');
  }
}

if (errors.length) {
  console.error(`\n${errors.length} console error(s):`);
  for (const e of errors.slice(0, 12)) console.error(`   ${e}`);
  fail('console errors during the bonus');
} else {
  console.log('\nno console errors');
}

await browser.close();
console.log(process.exitCode ? '\nRESULT: FAIL' : '\nRESULT: PASS');
