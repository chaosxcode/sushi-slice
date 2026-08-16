#!/usr/bin/env node
/** Browser smoke/visual capture for the opt-in Spine symbol pilot showroom. */

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const url = args.find((value) => /^https?:/.test(value)) || 'http://localhost:8788/?symbolspine=1';
const mobile = args.includes('--mobile');
const output = args.find((value) => value.startsWith('/')) || `/tmp/sushi-spine-pilots${mobile ? '-mobile' : ''}`;
mkdirSync(output, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--mute-audio'],
});
const context = await browser.newContext({
  viewport: mobile ? { width: 430, height: 932 } : { width: 1440, height: 900 },
  deviceScaleFactor: mobile ? 2 : 1,
});
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__spinePilotsReady === true, null, { timeout: 15000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${output}/idle.png` });

for (const id of ['wasabi', 'tuna', 'cleavers', 'octopus']) {
  await page.locator(`[data-pilot="${id}"] [data-action="replay"]`).click();
}
await page.waitForTimeout(260);
await page.screenshot({ path: `${output}/reveal-260ms.png` });
await page.waitForTimeout(420);
await page.screenshot({ path: `${output}/reveal-680ms.png` });

const runtime = await page.evaluate(() => Object.fromEntries(
  Object.entries(window.__spinePilots).map(([id, spine]) => [id, {
    animations: spine.skeleton.data.animations.map((animation) => animation.name),
    bones: spine.skeleton.bones.length,
    slots: spine.skeleton.slots.length,
    current: spine.state.getCurrent(0)?.animation?.name,
  }]),
));
await browser.close();
console.log(JSON.stringify({ url, output, errors, runtime }, null, 2));
if (errors.length) process.exit(1);
