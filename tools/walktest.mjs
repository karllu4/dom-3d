// Simulated walking with fixed time steps (independent of render speed). Reports where the player ends up.
// Usage: node tools/walktest.mjs [url] [house-id]      cases: houses/<id>/walktest.json = [name, x, y, feet, yaw, seconds walking forward, open front door first]
import { chromePath } from './chrome.mjs';
import { chromium } from 'playwright-core';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
const base = process.argv[2] ?? 'http://localhost:5173/';
const house = process.argv[3] ?? 'korlandy';
const tests = JSON.parse(fs.readFileSync(new URL(`../houses/${house}/walktest.json`, import.meta.url), 'utf8'));
const exe = chromePath();
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`${base}?house=${house}`);
await page.waitForFunction(() => window.dom3d);
const res = await page.evaluate((tests) => {
  const d = window.dom3d; d.menu.classList.add('hidden');
  const p = d.player; p.controls.isLocked = true;
  const out = [];
  for (const [name, x, y, feet, yaw, secs, openDoor] of tests) {
    if (d.doors[0].open !== openDoor) { d.doors[0].toggle(); }
    for (let i = 0; i < 60; i++) for (const dd of d.doors) dd.update(0.05);
    p.teleport(x, y, feet, yaw);
    const ev = (t, code) => window.dispatchEvent(new KeyboardEvent(t, { code }));
    ev('keydown', 'KeyW');
    for (let i = 0; i < secs / 0.05; i++) p.update(0.05);
    ev('keyup', 'KeyW');
    for (let i = 0; i < 10; i++) p.update(0.05);
    const room = (() => { const lv = p.feet > 2.3 ? d.house.levels[1] : d.house.levels[0]; for (const r of lv.rooms) { const ring = r.outer; let ins = false; for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) { const [xi, yi] = ring[a], [xj, yj] = ring[b]; if ((yi > p.pos.y) !== (yj > p.pos.y) && p.pos.x < ((xj - xi) * (p.pos.y - yi)) / (yj - yi) + xi) ins = !ins; } if (ins) return r.ids.join('+'); } return 'outside'; })();
    out.push(`${name}\n   start (${x}, ${y}, ${feet})  ->  end x=${p.pos.x.toFixed(2)} y=${p.pos.y.toFixed(2)} feet=${p.feet.toFixed(2)} in ${room}`);
  }
  return out.join('\n');
}, tests);
console.log(res);
await browser.close();
