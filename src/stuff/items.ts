import type { Pt } from '../types';

/** Everything that can turn up in a cupboard. */
export type ItemKind = 'camera' | 'radio' | 'drive' | 'disc' | 'game' | 'app' | 'food' | 'weapon' | 'wand';
export interface ItemDef { id: string; name: string; icon: string; kind: ItemKind }

const def = (id: string, name: string, icon: string, kind: ItemKind): ItemDef => ({ id, name, icon, kind });
export const ITEMS: Record<string, ItemDef> = Object.fromEntries([
  def('camera', 'Camera', '📷', 'camera'),
  def('radio', 'Radio', '📻', 'radio'),
  def('drive', 'Flash drive', '💾', 'drive'),
  def('disc-morning', 'Music disc “Morning on the Plot”', '💿', 'disc'),
  def('disc-pines', 'Music disc “Young Pines”', '💿', 'disc'),
  def('disc-night', 'Music disc “Night Shift”', '💿', 'disc'),
  def('disc-polka', 'Music disc “Kitchen Polka”', '💿', 'disc'),
  def('game-snake', 'Game: Garden Snake', '🐍', 'game'),
  def('game-bricks', 'Game: Brick Wall', '🧱', 'game'),
  def('game-pairs', 'Game: Pairs', '🃏', 'game'),
  def('game-mines', 'Game: Mole Field', '🕳️', 'game'),
  def('app-notepad', 'Notepad (install disc)', '📝', 'app'),
  def('app-paint', 'Paint (install disc)', '🎨', 'app'),
  def('apple', 'Apple', '🍎', 'food'),
  def('bread', 'Loaf of bread', '🍞', 'food'),
  def('cheese', 'Cheese', '🧀', 'food'),
  def('honey', 'Jar of honey', '🍯', 'food'),
  def('chocolate', 'Chocolate', '🍫', 'food'),
  def('sword', 'Sword', '🗡️', 'weapon'),
  def('spear', 'Spear', '🔱', 'weapon'),
  def('crossbow', 'Crossbow', '🏹', 'weapon'),
  def('wand', 'Wand', '🪄', 'wand'),
].map((d) => [d.id, d]));

export const WEAPONS: Record<string, { range: number; damage: number; cooldown: number }> = {
  sword: { range: 2.6, damage: 3, cooldown: 0.45 },
  spear: { range: 3.8, damage: 2, cooldown: 0.5 },
  crossbow: { range: 30, damage: 4, cooldown: 1.3 },
};

/** A cupboard, wardrobe or cabinet: `ring` is its footprint in plan coordinates. */
export interface Cupboard { name: string; ring: Pt[]; floorZ: number; active: () => boolean; items: string[] }

const shuffle = <T>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/**
 * Fill the cupboards, new on each page load. Every one-of-a-kind thing is in one of `own` (your house), so it can
 * always be found; every cupboard anywhere also gets something random.
 */
export function stock(own: Cupboard[], others: Cupboard[]) {
  const all = Object.values(ITEMS);
  const unique = shuffle(all.filter((d) => d.kind !== 'food').map((d) => d.id));
  const food = all.filter((d) => d.kind === 'food').map((d) => d.id);
  const extra = [...food, ...food, ...food, ...all.filter((d) => d.kind === 'disc' || d.kind === 'game' || d.kind === 'weapon').map((d) => d.id)];
  const order = shuffle([...own]);
  if (order.length) unique.forEach((id, i) => order[i % order.length].items.push(id));
  for (const c of [...own, ...others]) {
    const n = c.items.length ? (Math.random() < 0.5 ? 1 : 0) : 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) c.items.push(pick(c.items.length ? food : extra));
  }
}

/** Nearest point of a footprint's outline to (x, y). */
export function nearestOn(ring: Pt[], x: number, y: number): Pt {
  let best: Pt = ring[0], bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
    const ex = bx - ax, ey = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    const p: Pt = [ax + ex * t, ay + ey * t], d = Math.hypot(x - p[0], y - p[1]);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
