// CI smoke test: load the built site headless, fail on any page error or when the scene doesn't come up.
// Usage: node tools/smoke.mjs [url]
import { chromium } from 'playwright-core';
import { chromePath } from './chrome.mjs';
const browser = await chromium.launch({ executablePath: chromePath(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const base = process.argv[2] ?? 'http://localhost:4173/';
const { houses } = await (await fetch(new URL('houses/index.json', base))).json();
const errors = [];
for (const { id } of houses) {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', (e) => errors.push(`${id}: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${id}: HTTP ${r.status()} ${r.url()}`); });
  await page.goto(new URL(`?house=${id}`, base).href);
  try { await page.waitForFunction(() => window.dom3d, null, { timeout: 60000 }); }
  catch { errors.push(`${id}: scene did not initialise (window.dom3d missing)`); }
  await page.close();
}
await browser.close();
if (!houses.length) errors.push('no houses in houses/index.json');
if (errors.length) { console.error('SMOKE FAILED:\n' + errors.join('\n')); process.exit(1); }
console.log(`smoke ok: ${houses.map((h) => h.id).join(', ')}`);
