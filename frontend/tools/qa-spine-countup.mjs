// Focused visual/runtime QA for the Sushi Slice reskin of the Zeus countup rig.
// Usage: node tools/qa-spine-countup.mjs [url] [output-dir]
import { chromium } from 'playwright';
import { mkdirSync, rmSync, writeFileSync } from 'fs';

const url = process.argv[2] || 'http://127.0.0.1:5186/?debug=1';
const outputDir = process.argv[3] || './qa/spine-countup';
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    '--mute-audio',
  ],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const errors = [];
const failedRequests = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(String(error)));
page.on('requestfailed', (request) => failedRequests.push(`${request.method()} ${request.url()}`));

await page.goto(url, { waitUntil: 'networkidle' });
await page.locator('#loader-start').click();
await page.waitForTimeout(900);
await page.waitForFunction(() => document.getElementById('bigwin')?.classList.contains('spine-ready'), null, {
  timeout: 12000,
});

const tiers = [
  { tag: 'big', winX: 50, amount: 50, level: 5, isMaxWin: false, maxWinX: 15000 },
  { tag: 'mega', winX: 150, amount: 150, level: 6, isMaxWin: false, maxWinX: 15000 },
  { tag: 'super-mega', winX: 600, amount: 600, level: 7, isMaxWin: false, maxWinX: 15000 },
  { tag: 'epic', winX: 3000, amount: 3000, level: 7, isMaxWin: false, maxWinX: 15000 },
  { tag: 'total', winX: 15000, amount: 15000, level: 7, isMaxWin: true, maxWinX: 15000 },
];

async function startTier(tier) {
  await page.evaluate(async (options) => {
    const module = await import('/src/fx.ts');
    window.__countupQaPromise = module.bigWinCard({ ...options, bet: 1, holdMs: 10000 });
  }, tier);
}

async function advanceSpine(seconds) {
  await page.evaluate(async (delta) => {
    const module = await import('/src/spine-countup.ts');
    const runtime = module.sushiCountupSpine.runtime;
    if (!runtime) return;
    runtime.state.update(delta);
    runtime.skeleton.update(delta);
    runtime.state.apply(runtime.skeleton);
    runtime.skeleton.updateWorldTransform();
  }, seconds);
}

const states = [];
for (const tier of tiers) {
  await startTier(tier);
  await page.waitForTimeout(950);
  await page.screenshot({ path: `${outputDir}/desktop-${tier.tag}-trigger.png` });
  // Headless SwiftShader throttles WebGL rAF heavily. Advance the official
  // AnimationState directly so the capture represents the settled idle pose.
  await advanceSpine(3.2);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${outputDir}/desktop-${tier.tag}-idle.png` });
  states.push(
    await page.evaluate((tag) => {
      const root = document.getElementById('bigwin');
      const canvas = document.getElementById('bigwin-spine');
      const hero = document.getElementById('bigwin-hero');
      const amount = document.getElementById('bigwin-amount');
      return {
        tag,
        rootClass: root?.className ?? '',
        canvas: canvas?.getBoundingClientRect().toJSON() ?? null,
        hero: hero?.getBoundingClientRect().toJSON() ?? null,
        amount: amount?.textContent ?? '',
        amountRect: amount?.getBoundingClientRect().toJSON() ?? null,
      };
    }, tier.tag),
  );
  await page.evaluate(() =>
    document.getElementById('bigwin')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
  );
  await page.waitForTimeout(220);
  await page.screenshot({ path: `${outputDir}/desktop-${tier.tag}-remove.png` });
  await page.waitForFunction(() => !document.getElementById('bigwin')?.classList.contains('open'), null, {
    timeout: 3000,
  });
}

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(250);
await startTier(tiers[4]);
await page.waitForTimeout(300);
await advanceSpine(3.2);
await page.waitForTimeout(120);
await page.screenshot({ path: `${outputDir}/mobile-total-idle.png` });
states.push(
  await page.evaluate(() => {
    const canvas = document.getElementById('bigwin-spine');
    const hero = document.getElementById('bigwin-hero');
    const amount = document.getElementById('bigwin-amount');
    return {
      tag: 'mobile-total',
      canvas: canvas?.getBoundingClientRect().toJSON() ?? null,
      hero: hero?.getBoundingClientRect().toJSON() ?? null,
      amount: amount?.textContent ?? '',
      amountRect: amount?.getBoundingClientRect().toJSON() ?? null,
    };
  }),
);
await page.evaluate(() =>
  document.getElementById('bigwin')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
);
await page.waitForTimeout(1300);

const report = { url, states, errors, failedRequests };
writeFileSync(`${outputDir}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
await context.close();
await browser.close();
console.log(JSON.stringify(report, null, 2));
