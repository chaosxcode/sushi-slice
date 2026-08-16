#!/usr/bin/env node
/** Verify all eleven Spine rigs inside the real 6x6 board renderer. */

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const url = args.find((value) => /^https?:/.test(value)) || 'http://localhost:8788/?boardqa=1';
const mobile = args.includes('--mobile');
const output = `/tmp/sushi-live-spine-board${mobile ? '-mobile' : ''}`;
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--mute-audio'],
});
const page = await browser.newPage({
  viewport: mobile ? { width: 430, height: 932 } : { width: 1400, height: 900 },
  deviceScaleFactor: mobile ? 2 : 1,
});
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForSelector('#loader-start', { state: 'visible', timeout: 30000 });
await page.click('#loader-start');
await page.waitForFunction(() => window.__board && getComputedStyle(document.getElementById('loader')).display === 'none', null, { timeout: 30000 });
// Let the game's one-time attract close finish so it cannot race this forced
// all-symbol inspection board.
await page.waitForTimeout(2600);

await page.evaluate(() => {
  const ids = ['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4', 'SC', 'PP'];
  const symbols = Array.from({ length: 36 }, (_unused, index) => ids[index % ids.length]);
  window.__board.setField(symbols, Array(36).fill(0), true);
});
await page.waitForTimeout(260);
await page.screenshot({ path: `${output}/entrances.png` });
await page.waitForTimeout(900);
await page.screenshot({ path: `${output}/idles.png` });
await page.waitForFunction(
  () => window.__board.tiles.filter(Boolean).every((tile) => tile.spineSymbol?.state.getCurrent(0)?.loop === true),
  null,
  { timeout: 15000 },
);

const result = await page.evaluate(() => {
  const tiles = window.__board.tiles.filter(Boolean);
  const spines = tiles.map((tile) => tile.spineSymbol).filter(Boolean);
  const bySymbol = Object.fromEntries(['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4', 'SC', 'PP'].map((symbol) => {
    const matches = tiles.filter((tile) => tile.sym === symbol && tile.spineSymbol);
    return [symbol, {
      count: matches.length,
      current: [...new Set(matches.map((tile) => tile.spineSymbol.state.getCurrent(0)?.animation?.name))],
    }];
  }));
  const backdrop = document.getElementById('board-backdrop');
  const style = getComputedStyle(backdrop);
  const rect = backdrop.getBoundingClientRect();
  return {
    tileCount: tiles.length,
    spineCount: spines.length,
    bySymbol,
    backdrop: {
      opacity: style.opacity,
      background: style.backgroundImage,
      shadow: style.boxShadow,
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    },
  };
});
await page.evaluate(() => {
  const ids = ['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4', 'SC', 'PP'];
  window.__board.setField(Array.from({ length: 36 }, (_unused, index) => ids[index % ids.length]), Array(36).fill(0), false);
});
await page.waitForTimeout(420);
await page.screenshot({ path: `${output}/glass-light-a.png` });
await page.waitForTimeout(900);
await page.screenshot({ path: `${output}/glass-light-b.png` });
await browser.close();
console.log(JSON.stringify({ url, output, errors, result }, null, 2));
if (errors.length || result.spineCount !== 36 || result.backdrop.opacity !== '0.6') process.exit(1);
