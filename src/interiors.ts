import * as THREE from 'three';
import type { NeighbourhoodJ, Pt, Rect } from './types';
import { flatGeometry, pointInRing, signedArea } from './geometry';
import { World, solidFromPoly, type Solid } from './physics';
import { monitor, screenPlane } from './screens';

/**
 * Enterable neighbour houses: hollow walls on the cadastre footprint, one locked front door (a boss key opens it)
 * and a random interior (partitions with doorways, furniture by room type). Every partition and piece of furniture is
 * checked on a walking grid, so no part of a house is ever cut off from its front door.
 */
type Spec = NeighbourhoodJ['houses'][number];
type Feature = Spec['features'][number];

const WALL = 0.25, PARTITION = 0.12, DOOR_W = 1.1, DOOR_H = 2.15, GAP = 1.1, CELL = 0.2, BODY = 0.25;

export interface Edge { a: Pt; b: Pt; l: number; n: Pt; score: number }

/** Wall edges with outward normals; score = how much of the edge faces our house (plan 7, 7). */
export function edgesOf(ring: Pt[]): Edge[] {
  const k = signedArea(ring) > 0 ? 1 : -1;
  const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
  const tl = Math.hypot(7 - cx, 7 - cy), to: Pt = [(7 - cx) / tl, (7 - cy) / tl];
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: Pt = [(k * (b[1] - a[1])) / l, (-k * (b[0] - a[0])) / l];
    return { a, b, l, n, score: Math.max(0, n[0] * to[0] + n[1] * to[1]) * l };
  });
}

export const frontEdge = (ring: Pt[]) => edgesOf(ring).reduce((best, e) => (e.score > best.score ? e : best));

/** Point at t (0..1, left to right as seen from outside) along an edge. */
function alongEdge(e: Edge, t: number): Pt {
  const right: Pt = [e.n[1], -e.n[0]];
  const flip = (e.b[0] - e.a[0]) * right[0] + (e.b[1] - e.a[1]) * right[1] < 0;
  const [l, r] = flip ? [e.b, e.a] : [e.a, e.b];
  return [l[0] + (r[0] - l[0]) * t, l[1] + (r[1] - l[1]) * t];
}

/** Where the front door goes: the photographed door if there is one, else a free stretch of the wall facing us. */
function placeDoor(ring: Pt[], spec: Spec | undefined, others: Pt[][]): { edge: Edge; t: number; feature?: Feature } {
  const front = frontEdge(ring);
  /** semi-detached houses share a wall: nothing may stand in front of the door */
  const open = (e: Edge, t: number) => {
    const [x, y] = alongEdge(e, t);
    return [0.3, 0.8, 1.4].every((d) => !others.some((o) => pointInRing(x + e.n[0] * d, y + e.n[1] * d, o)));
  };
  const fit = (e: Edge, t: number) => Math.min(1 - (DOOR_W / 2 + 0.3) / e.l, Math.max((DOOR_W / 2 + 0.3) / e.l, t));
  const photographed = spec?.features.find((f) => f.type === 'door' && (f.w ?? 1) <= 1.7);
  if (photographed && front.l >= DOOR_W + 0.6 && open(front, fit(front, photographed.t))) return { edge: front, t: fit(front, photographed.t), feature: photographed };
  const edges = edgesOf(ring).filter((e) => e.l >= DOOR_W + 0.6).sort((a, b) => b.score - a.score || b.l - a.l);
  for (const e of edges) {
    const taken = e.a === front.a ? (spec?.features ?? []).filter((f) => f.type !== 'number') : [];
    for (const t0 of [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95]) {
      const t = fit(e, t0);
      if (open(e, t) && taken.every((f) => Math.abs(f.t - t) * e.l > ((f.w ?? 1) + DOOR_W) / 2 + 0.1)) return { edge: e, t };
    }
  }
  return { edge: edges[0] ?? front, t: 0.5 };
}

export class Home {
  open = false;
  locked = true;
  center: Pt;
  floorZ: number;
  label = '';
  /** a free spot inside, for something worth finding */
  loot = new THREE.Vector3();
  /** the lift down to the tunnels, and where the computer and the TV stand (plan) */
  lift: Pt = [0, 0];
  computer: Pt = [0, 0];
  tv: Pt = [0, 0];
  lamps: THREE.Vector3[] = [];
  /** furniture you can open */
  cupboards: { name: string; ring: Pt[] }[] = [];
  private angle = 0;

  constructor(public id: number, public ring: Pt[], public middle: Pt, center: Pt, floorZ: number, private leaf: THREE.Group, private swing: number,
    private doorSolid: Solid, private lockPlate: THREE.MeshStandardMaterial, private inner: THREE.Group) {
    this.center = center; this.floorZ = floorZ;
    this.setLabel();
  }

  /** set by the game: spends a key if there is one */
  useKey: () => boolean = () => false;
  onUnlock: (home: Home) => void = () => {};
  onMessage: (m: string) => void = () => {};

  private setLabel() { this.label = `Neighbour ${this.id}${this.locked ? ' (locked – needs a boss key)' : ''}`; }

  contains(x: number, y: number) { return pointInRing(x, y, this.ring); }
  /** false while the neighbourhood is switched off (H): the door cannot be used then */
  get active() { return shown(this.inner); }
  /** things added to the house from outside (the lift pad) */
  get group(): THREE.Object3D { return this.inner; }

  toggle() {
    if (this.locked) {
      if (!this.useKey()) { this.onMessage('Locked. Bosses carry the keys: defeat one with your light'); return; }
      this.unlock();
      return;
    }
    this.open = !this.open;
  }

  /** from the door, or from the lift below */
  unlock() {
    this.locked = false; this.setLabel();
    this.lockPlate.color.set(0x2fbf4a); this.lockPlate.emissive.set(0x1a7a2c);
    this.open = true;
    this.onUnlock(this);
  }

  update(dt: number) {
    const goal = this.open ? this.swing : 0;
    this.angle += Math.sign(goal - this.angle) * Math.min(Math.abs(goal - this.angle), dt * 3);
    this.leaf.rotation.y = this.angle;
    this.doorSolid.off = this.open || !shown(this.inner);       // not shown = the whole neighbourhood is switched off (H)
  }

  /** furniture is only drawn near the camera (16 houses would be a lot of draw calls) */
  cull(cam: THREE.Vector3) { this.inner.visible = Math.hypot(cam.x - this.middle[0], cam.z - this.middle[1]) < 28; }
}

/** visible as far as the neighbourhood toggle goes (ignores the distance culling of `o` itself) */
const shown = (o: THREE.Object3D) => { for (let p = o.parent; p; p = p.parent) if (!p.visible) return false; return true; };

const cube = new THREE.BoxGeometry(1, 1, 1);
const paint = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, glow = 0, rough = 0.85) {
  const key = `${color}|${glow}|${rough}`;
  let m = paint.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, emissive: color, emissiveIntensity: glow }); paint.set(key, m); }
  return m;
}
/** box of size w × h × d with its centre at (x, y, z) */
function block(parent: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material | THREE.Material[], x: number, y: number, z: number) {
  const o = new THREE.Mesh(cube, m);
  o.scale.set(w, h, d); o.position.set(x, y, z); o.receiveShadow = true;
  parent.add(o);
  return o;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const shuffle = <T>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hits = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const grow = (r: Rect, d: number): Rect => [r[0] - d, r[1] - d, r[2] + d, r[3] + d];

function edgeDistance(x: number, y: number, ring: Pt[]) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
    const ex = bx - ax, ey = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
  }
  return best;
}

/** Walking grid over the floor, in the house's own frame: which cells a body can stand in and reach from the door. */
class Grid {
  private nx: number; private ny: number;
  private base: Uint8Array;
  private x0: number; private y0: number;
  private start = -1;

  constructor(ring: Pt[], entry: Pt) {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    this.x0 = Math.min(...xs); this.y0 = Math.min(...ys);
    this.nx = Math.ceil((Math.max(...xs) - this.x0) / CELL); this.ny = Math.ceil((Math.max(...ys) - this.y0) / CELL);
    this.base = new Uint8Array(this.nx * this.ny);
    let bd = Infinity;
    for (let i = 0; i < this.base.length; i++) {
      const [x, y] = this.at(i);
      if (!pointInRing(x, y, ring) || edgeDistance(x, y, ring) < WALL + BODY * 0.95) continue;
      this.base[i] = 1;
      const d = Math.hypot(x - entry[0], y - entry[1]);
      if (d < bd) { bd = d; this.start = i; }
    }
  }

  at(i: number): Pt { return [this.x0 + ((i % this.nx) + 0.5) * CELL, this.y0 + (Math.floor(i / this.nx) + 0.5) * CELL]; }

  private cells(blocked: Rect[]) {
    const c = this.base.slice();
    for (const r of blocked) {
      const [a, b, d, e] = grow(r, BODY * 1.1);
      for (let j = Math.max(0, Math.floor((b - this.y0) / CELL)); j < Math.min(this.ny, Math.ceil((e - this.y0) / CELL)); j++)
        for (let i = Math.max(0, Math.floor((a - this.x0) / CELL)); i < Math.min(this.nx, Math.ceil((d - this.x0) / CELL)); i++) {
          const x = this.x0 + (i + 0.5) * CELL, y = this.y0 + (j + 0.5) * CELL;
          if (x > a && x < d && y > b && y < e) c[j * this.nx + i] = 0;
        }
    }
    return c;
  }

  private flood(c: Uint8Array, from: number): number[] {
    if (from < 0 || !c[from]) return [];
    const out = [from]; c[from] = 0;
    for (let k = 0; k < out.length; k++) {
      const i = out[k], x = i % this.nx;
      for (const j of [x > 0 ? i - 1 : -1, x < this.nx - 1 ? i + 1 : -1, i - this.nx, i + this.nx]) if (j >= 0 && j < c.length && c[j]) { c[j] = 0; out.push(j); }
    }
    return out;
  }

  /** where you can get to on foot from the front door */
  reachable(blocked: Rect[]): Pt[] { return this.flood(this.cells(blocked), this.start).map((i) => this.at(i)); }

  /** standable cells that are cut off from the front door (some are: narrow jogs of the footprint) */
  cutOff(blocked: Rect[]) {
    const c = this.cells(blocked);
    const free = c.reduce((a, v) => a + v, 0);
    return free - this.flood(c, this.start).length;
  }

  /** connected areas once the doorways are shut = rooms */
  rooms(blocked: Rect[]): Pt[][] {
    const c = this.cells(blocked), out: Pt[][] = [];
    for (let i = 0; i < c.length; i++) if (c[i]) { const cells = this.flood(c, i); if (cells.length >= 25) out.push(cells.map((j) => this.at(j))); }
    return out.sort((a, b) => b.length - a.length);
  }
}

// ---------- furniture: local frame with the back at -d/2 (against a wall) and the front towards +z
interface Item { w: number; d: number; h: number; build(g: THREE.Group, accent: number, wood: number): void }
const legs = (g: THREE.Group, w: number, d: number, h: number, m: THREE.Material) => {
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) block(g, 0.06, h, 0.06, m, x * (w / 2 - 0.08), h / 2, z * (d / 2 - 0.08));
};
const ITEMS = {
  sofa: { w: 2.2, d: 0.95, h: 0.85, build(g, c) { block(g, 2.2, 0.42, 0.95, mat(c), 0, 0.21, 0); block(g, 2.2, 0.45, 0.22, mat(c), 0, 0.64, -0.36); for (const x of [-1, 1]) block(g, 0.2, 0.25, 0.95, mat(c), x, 0.54, 0); for (const x of [-0.45, 0.45]) block(g, 0.82, 0.12, 0.66, mat(0xd8d0c2), x, 0.48, 0.08); } },
  tv: { w: 1.7, d: 0.42, h: 1.3, build(g, _c, wd) { block(g, 1.7, 0.45, 0.42, mat(wd), 0, 0.225, 0); block(g, 1.3, 0.75, 0.06, mat(0x15161a, 0, 0.3), 0, 0.88, -0.05); const s = screenPlane(1.2, 0.65); s.position.set(0, 0.88, -0.015); g.add(s); } },
  bed: { w: 1.7, d: 2.1, h: 0.6, build(g, c, wd) { block(g, 1.7, 0.3, 2.1, mat(wd), 0, 0.15, 0); block(g, 1.62, 0.2, 2.0, mat(0xece8de), 0, 0.4, 0.02); block(g, 1.64, 0.06, 1.35, mat(c), 0, 0.52, 0.33); for (const x of [-0.4, 0.4]) block(g, 0.6, 0.12, 0.38, mat(0xfbf9f3), x, 0.55, -0.72); block(g, 1.7, 0.75, 0.08, mat(wd), 0, 0.55, -1.01); } },
  wardrobe: { w: 1.6, d: 0.62, h: 2.2, build(g, _c, wd) { block(g, 1.6, 2.2, 0.62, mat(wd), 0, 1.1, 0); block(g, 0.02, 2.05, 0.01, mat(0x3a2f26), 0, 1.1, 0.312); for (const x of [-0.08, 0.08]) block(g, 0.03, 0.22, 0.03, mat(0x9a9a9a, 0, 0.3), x, 1.1, 0.325); } },
  shelf: { w: 1.0, d: 0.32, h: 1.9, build(g, _c, wd) { block(g, 1.0, 1.9, 0.04, mat(wd), 0, 0.95, -0.14); for (const x of [-0.48, 0.48]) block(g, 0.04, 1.9, 0.32, mat(wd), x, 0.95, 0); for (let i = 0; i < 5; i++) { const y = 0.05 + i * 0.44; block(g, 0.94, 0.04, 0.3, mat(wd), 0, y, 0); if (i < 4) for (let x = -0.4; x < 0.36; x += rand(0.07, 0.13)) { const h = rand(0.2, 0.34); block(g, 0.055, h, 0.2, mat(pick([0x8c3b32, 0x35566e, 0x4c6b45, 0xc59a3d, 0x6a5573, 0xd8d0c2])), x, y + 0.02 + h / 2, 0); } } } },
  desk: { w: 1.4, d: 1.25, h: 0.76, build(g, c, wd) { const t = new THREE.Group(); t.position.z = -0.29; g.add(t); block(t, 1.4, 0.05, 0.66, mat(wd), 0, 0.74, 0); legs(t, 1.4, 0.66, 0.72, mat(0x2b2b2e)); block(t, 0.55, 0.34, 0.04, mat(0x15161a), 0, 1.02, -0.18); const s = screenPlane(0.5, 0.29, monitor.material); s.position.set(0, 1.02, -0.155); t.add(s); block(t, 0.04, 0.12, 0.04, mat(0x15161a), 0, 0.82, -0.18); block(g, 0.48, 0.07, 0.48, mat(c), 0, 0.46, 0.34); block(g, 0.48, 0.55, 0.07, mat(c), 0, 0.78, 0.56); block(g, 0.07, 0.44, 0.07, mat(0x2b2b2e), 0, 0.22, 0.34); } },
  table: { w: 1.9, d: 2.1, h: 0.76, build(g, c, wd) { block(g, 1.6, 0.06, 0.9, mat(wd), 0, 0.74, 0); legs(g, 1.6, 0.9, 0.72, mat(wd)); for (const x of [-0.4, 0.4]) for (const z of [-1, 1]) { block(g, 0.42, 0.06, 0.42, mat(c), x, 0.45, z * 0.68); block(g, 0.42, 0.5, 0.05, mat(c), x, 0.72, z * 0.89); block(g, 0.34, 0.42, 0.34, mat(0x3b3128), x, 0.21, z * 0.68); } block(g, 0.3, 0.09, 0.3, mat(0xe9e4da), 0, 0.82, 0); } },
  kitchen: { w: 2.4, d: 0.65, h: 0.92, build(g, c) { block(g, 2.4, 0.86, 0.62, mat(c), 0, 0.43, -0.015); block(g, 2.42, 0.05, 0.65, mat(0x3c3c40, 0, 0.4), 0, 0.885, 0); block(g, 0.5, 0.012, 0.4, mat(0xaab0b6, 0, 0.25), -0.6, 0.915, 0); block(g, 0.04, 0.24, 0.04, mat(0xaab0b6, 0, 0.25), -0.6, 1.03, -0.24); block(g, 0.55, 0.012, 0.45, mat(0x121214, 0, 0.2), 0.55, 0.915, 0); for (let x = -0.9; x <= 0.9; x += 0.6) block(g, 0.2, 0.03, 0.02, mat(0x9a9a9a), x, 0.72, 0.305); block(g, 2.4, 0.6, 0.34, mat(c), 0, 1.85, -0.155); } },
  fridge: { w: 0.66, d: 0.66, h: 1.95, build(g) { block(g, 0.66, 1.95, 0.64, mat(0xd9dde0, 0, 0.35), 0, 0.975, 0); block(g, 0.62, 0.015, 0.01, mat(0x55585c), 0, 1.25, 0.325); for (const y of [1.0, 1.5]) block(g, 0.04, 0.35, 0.04, mat(0x8a8e92, 0, 0.3), -0.24, y, 0.34); } },
  bath: { w: 1.75, d: 0.8, h: 0.6, build(g) { block(g, 1.75, 0.55, 0.8, mat(0xf4f4f2, 0, 0.3), 0, 0.275, 0); block(g, 1.55, 0.02, 0.6, mat(0x9fd0e0, 0.15, 0.1), 0, 0.555, 0); block(g, 0.04, 0.2, 0.04, mat(0xaab0b6, 0, 0.25), -0.7, 0.68, -0.33); } },
  toilet: { w: 0.45, d: 0.68, h: 0.8, build(g) { block(g, 0.45, 0.8, 0.18, mat(0xf4f4f2, 0, 0.3), 0, 0.4, -0.25); block(g, 0.38, 0.4, 0.48, mat(0xf4f4f2, 0, 0.3), 0, 0.2, 0.09); } },
  vanity: { w: 0.9, d: 0.5, h: 0.9, build(g, _c, wd) { block(g, 0.9, 0.78, 0.48, mat(wd), 0, 0.39, -0.01); block(g, 0.92, 0.1, 0.5, mat(0xf4f4f2, 0, 0.3), 0, 0.83, 0); block(g, 0.7, 0.75, 0.02, mat(0xbcd3dd, 0.25, 0.1), 0, 1.5, -0.235); } },
  chest: { w: 1.0, d: 0.48, h: 0.85, build(g, _c, wd) { block(g, 1.0, 0.85, 0.48, mat(wd), 0, 0.425, 0); for (const y of [0.22, 0.47, 0.72]) block(g, 0.3, 0.03, 0.02, mat(0x9a9a9a, 0, 0.3), 0, y, 0.25); block(g, 0.14, 0.22, 0.14, mat(0xffd9a0, 0.9), 0.3, 0.98, 0); } },
  plant: { w: 0.5, d: 0.5, h: 1.3, build(g) { block(g, 0.32, 0.36, 0.32, mat(0xa9633f), 0, 0.18, 0); for (let i = 0; i < 9; i++) block(g, rand(0.16, 0.3), rand(0.16, 0.3), rand(0.16, 0.3), mat(pick([0x3f6b35, 0x4f8040, 0x2f5530])), rand(-0.12, 0.12), rand(0.45, 1.1), rand(-0.12, 0.12)); } },
  armchair: { w: 0.9, d: 0.85, h: 0.9, build(g, c) { block(g, 0.9, 0.4, 0.85, mat(c), 0, 0.2, 0); block(g, 0.9, 0.5, 0.2, mat(c), 0, 0.65, -0.32); for (const x of [-0.38, 0.38]) block(g, 0.14, 0.22, 0.85, mat(c), x, 0.51, 0); } },
} satisfies Record<string, Item>;

type ItemName = keyof typeof ITEMS;
const STORAGE = new Map<Item, string>([[ITEMS.wardrobe, 'wardrobe'], [ITEMS.chest, 'chest of drawers'], [ITEMS.kitchen, 'kitchen cupboard'], [ITEMS.tv, 'TV cabinet'], [ITEMS.vanity, 'bathroom cabinet']]);
const ROOMS: Record<string, ItemName[]> = {
  living: ['sofa', 'tv', 'armchair', 'shelf', 'plant', 'chest'],
  kitchen: ['kitchen', 'fridge', 'table', 'plant'],
  bedroom: ['bed', 'wardrobe', 'chest', 'plant'],
  study: ['desk', 'shelf', 'shelf', 'armchair', 'plant'],
  bathroom: ['bath', 'toilet', 'vanity'],
  studio: ['kitchen', 'bed', 'sofa', 'table', 'wardrobe', 'tv'],
};

/** Random room types: living room and kitchen in the two largest, a bathroom in the smallest, the rest bedrooms / study. */
function roomTypes(n: number): string[] {
  if (n <= 1) return ['studio'];
  if (n === 2) return ['living', 'kitchen'];
  const middle = shuffle(['bedroom', 'study', 'bedroom', 'bedroom', 'study', 'bedroom']).slice(0, n - 3);
  return ['living', 'kitchen', ...(n === 3 ? ['bedroom'] : ['bedroom', ...middle.slice(1)]), 'bathroom'];
}

export function buildHome(parent: THREE.Group, world: World, ring: Pt[], gz: number, eaveH: number, spec: Spec | undefined, outside: THREE.Material, id: number, others: Pt[][]) {
  const shell = new THREE.Group(), inner = new THREE.Group();
  parent.add(shell); shell.add(inner);
  const k = signedArea(ring) > 0 ? 1 : -1;
  const wallPaint = mat(pick([0xf1ead9, 0xe3ece4, 0xe8e2ee, 0xf3e1d3, 0xdfe8ef, 0xefe8c9]), 0.06);
  const solid = (pts: Pt[], z0: number, z1: number) => { const s = solidFromPoly(pts, z0, z1, 'neighbour'); world.solids.push(s); return s; };

  /** slab of wall on the edge a->b: from s0 to s1 metres along it, `depth` metres in from the outer face */
  const span = (e: Edge, s0: number, s1: number, depth: number, thick: number) => {
    const dx = (e.b[0] - e.a[0]) / e.l, dy = (e.b[1] - e.a[1]) / e.l;
    const P = (s: number, d: number): Pt => [e.a[0] + dx * s - e.n[0] * d, e.a[1] + dy * s - e.n[1] * d];
    return { quad: [P(s0, depth), P(s1, depth), P(s1, depth + thick), P(s0, depth + thick)], mid: P((s0 + s1) / 2, depth + thick / 2), rot: -Math.atan2(dy, dx) };
  };
  const slab = (g: THREE.Object3D, e: Edge, s0: number, s1: number, z0: number, z1: number, depth: number, thick: number, m: THREE.Material | THREE.Material[]) => {
    const p = span(e, s0, s1, depth, thick);
    block(g, s1 - s0, z1 - z0, thick, m, p.mid[0], gz + (z0 + z1) / 2, p.mid[1]).rotation.y = p.rot;
    return p.quad;
  };

  // ---------- front door position
  const door = placeDoor(ring, spec, others);
  const de = door.edge, dp = alongEdge(de, door.t);
  const ds = Math.hypot(dp[0] - de.a[0], dp[1] - de.a[1]), s0 = ds - DOOR_W / 2, s1 = ds + DOOR_W / 2;

  // ---------- outer walls (hollow), with the door opening
  const edges = edgesOf(ring);
  const reflex = (i: number) => {          // inner corner of an L: the wall runs past it, so no notch is left inside
    const a = ring[(i - 1 + ring.length) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
    return ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) * k < 0;
  };
  edges.forEach((e, i) => {
    const faces = [outside, outside, outside, outside, k > 0 ? wallPaint : outside, k > 0 ? outside : wallPaint];
    const from = reflex(i) ? -WALL : 0, to = e.l + (reflex((i + 1) % ring.length) ? WALL : 0);
    const isDoor = e.a === de.a && e.b === de.b;
    for (const [p0, p1] of isDoor ? [[from, s0], [s1, to]] : [[from, to]]) {
      if (p1 - p0 > 0.01) solid(slab(shell, e, p0, p1, 0, eaveH, 0, WALL, faces), gz, gz + eaveH);
    }
    if (isDoor) slab(shell, e, s0, s1, DOOR_H, eaveH, 0, WALL, faces);
  });

  // ---------- door leaf on its hinge, opening inwards
  const dx = (de.b[0] - de.a[0]) / de.l, dy = (de.b[1] - de.a[1]) / de.l;
  const hinge = span(de, s0, s0, WALL / 2, 0).mid;
  const leaf = new THREE.Group(); leaf.position.set(hinge[0], gz, hinge[1]); shell.add(leaf);
  const leafMesh = new THREE.Group(); leafMesh.rotation.y = -Math.atan2(dy, dx); leaf.add(leafMesh);
  const wood = pick([0x8a5a2e, 0x2c2523, 0x5c6066, 0x7a2f28, 0x2f4a5c]);
  block(leafMesh, DOOR_W, DOOR_H, 0.06, mat(wood, 0, 0.5), DOOR_W / 2, DOOR_H / 2, 0);
  for (const z of [-0.05, 0.05]) block(leafMesh, 0.05, 0.05, 0.04, mat(0xc9a54a, 0.2, 0.3), DOOR_W - 0.12, 1.02, z);
  const lock = new THREE.MeshStandardMaterial({ color: 0xd8261c, emissive: 0x8a120c, roughness: 0.4 });
  // lock light on both faces: red = locked, green = unlocked
  for (const z of [-0.036, 0.036]) block(leafMesh, 0.09, 0.14, 0.012, lock, DOOR_W - 0.12, 1.22, z);
  const doorSolid = solid(span(de, s0, s1, WALL / 2 - 0.04, 0.08).quad, gz, gz + DOOR_H);
  // turning by +90° about y maps (dx, dy) to (dy, -dx): pick the sign that swings the leaf into the house
  const swing = (-(dy * de.n[0] - dx * de.n[1]) >= 0 ? 1 : -1) * Math.PI * 0.55;

  // ---------- floor and ceiling
  const floor = new THREE.Mesh(flatGeometry({ outer: ring, holes: [] }, gz + 0.04, true), mat(pick([0x9b7650, 0x7d5c3e, 0xb08f66, 0x8d8d88]), 0.04));
  floor.receiveShadow = true; shell.add(floor);
  solid(ring, gz - 0.3, gz);                               // to stand on: the farthest houses are beyond the ground's edge
  const ceil = new THREE.Mesh(flatGeometry({ outer: ring, holes: [] }, gz + eaveH - 0.02, false), mat(0xf4f2ec, 0.08));
  ceil.castShadow = true; shell.add(ceil);

  // ---------- house frame for the interior (u along the longest wall)
  const long = edges.reduce((a, b) => (b.l > a.l ? b : a));
  const u: Pt = [(long.b[0] - long.a[0]) / long.l, (long.b[1] - long.a[1]) / long.l], v: Pt = [-u[1], u[0]];
  const toLocal = ([x, y]: Pt): Pt => [x * u[0] + y * u[1], x * v[0] + y * v[1]];
  const toPlan = ([a, b]: Pt): Pt => [u[0] * a + v[0] * b, u[1] * a + v[1] * b];
  const frame = new THREE.Group(); frame.position.y = gz; frame.rotation.y = -Math.atan2(u[1], u[0]); inner.add(frame);
  const local = ring.map(toLocal);
  const entry = toLocal(span(de, ds, ds, WALL + 0.6, 0).mid);
  const grid = new Grid(local, entry);
  const lsolid = (r: Rect, z1: number) => solid([toPlan([r[0], r[1]]), toPlan([r[2], r[1]]), toPlan([r[2], r[3]]), toPlan([r[0], r[3]])], gz, gz + z1);

  const SLIVER = 8;                      // cells (0.3 m²)
  // ---------- partitions: split the floor in two, again and again, each wall with a doorway
  const walls: Rect[] = [], gaps: Rect[] = [], clear: Rect[] = [[entry[0] - 0.9, entry[1] - 0.9, entry[0] + 0.9, entry[1] + 0.9]];
  const insideArea = (r: Rect) => {
    let n = 0;
    for (let x = r[0] + 0.25; x < r[2]; x += 0.5) for (let y = r[1] + 0.25; y < r[3]; y += 0.5) if (pointInRing(x, y, local)) n++;
    return n * 0.25;
  };
  const split = (r: Rect, depth: number) => {
    if (depth > 3 || insideArea(r) < rand(24, 34)) return;
    const axis = r[2] - r[0] > r[3] - r[1] ? 0 : 1;            // the wall cuts the longer side
    for (let attempt = 0; attempt < 8; attempt++) {
      const at = r[axis] + (r[axis + 2] - r[axis]) * rand(0.36, 0.64);
      const P = (s: number): Pt => (axis === 0 ? [at, s] : [s, at]);
      const R = (a: number, b: number, half: number): Rect => (axis === 0 ? [at - half, a, at + half, b] : [a, at - half, b, at + half]);
      const runs: [number, number][] = [];
      let from: number | null = null;
      for (let s = r[1 - axis]; s <= r[3 - axis] + 0.1; s += 0.05) {
        const [x, y] = P(s), inside = s <= r[3 - axis] && pointInRing(x, y, local);
        if (inside && from === null) from = s;
        if (!inside && from !== null) { runs.push([from, s]); from = null; }
      }
      const newWalls: Rect[] = [], newGaps: Rect[] = [];
      for (const [a, b] of runs) {
        if (b - a < GAP + 1.2) continue;
        const g0 = rand(a + 0.45, b - 0.45 - GAP);
        newWalls.push(R(a, g0, PARTITION / 2), R(g0 + GAP, b, PARTITION / 2));
        newGaps.push(R(g0, g0 + GAP, PARTITION / 2));
      }
      if (!newWalls.length || newWalls.some((w) => clear.some((c) => hits(w, c))) || grid.cutOff([...walls, ...newWalls]) > grid.cutOff(walls) + SLIVER) continue;
      walls.push(...newWalls); gaps.push(...newGaps);
      for (const g of newGaps) clear.push(grow(g, 0.55));
      const half = (lo: boolean): Rect => { const c: Rect = [...r]; c[lo ? axis + 2 : axis] = at; return c; };
      split(half(true), depth + 1); split(half(false), depth + 1);
      return;
    }
  };
  const xs = local.map((p) => p[0]), ys = local.map((p) => p[1]);
  split([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 0);
  const H = eaveH - 0.03;
  for (const w of walls) { block(frame, w[2] - w[0], H, w[3] - w[1], wallPaint, (w[0] + w[2]) / 2, H / 2, (w[1] + w[3]) / 2); lsolid(w, H); }
  for (const g of gaps) block(frame, g[2] - g[0], H - DOOR_H, g[3] - g[1], wallPaint, (g[0] + g[2]) / 2, (H + DOOR_H) / 2, (g[1] + g[3]) / 2);

  // ---------- furniture by room type, backs against walls
  const isWall = (x: number, y: number) => !pointInRing(x, y, local) || edgeDistance(x, y, local) < WALL || walls.some((w) => x > w[0] && x < w[2] && y > w[1] && y < w[3]);
  const placed: Rect[] = [];
  const cupboards: { name: string; ring: Pt[] }[] = [];
  const accent = pick([0x35566e, 0x8c3b32, 0x4c6b45, 0xc59a3d, 0x6a5573, 0x5d6168]), timber = pick([0xb48a5a, 0x7a5533, 0xd8c7a8, 0x4a3528]);
  const place = (it: Item, cells: Pt[]) => {
    for (let attempt = 0; attempt < 70; attempt++) {
      const c = pick(cells), dir = pick<Pt>([[1, 0], [-1, 0], [0, 1], [0, -1]]), side: Pt = [dir[1], -dir[0]];
      let t = 0;
      while (t < 25 && !isWall(c[0] + dir[0] * t, c[1] + dir[1] * t)) t += 0.03;
      const P = (s: number, depth: number): Pt => [c[0] + dir[0] * (t - depth) + side[0] * s, c[1] + dir[1] * (t - depth) + side[1] * s];
      const a = P(-it.w / 2, 0.04), b = P(it.w / 2, 0.04 + it.d);
      const r: Rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      let ok = true;
      for (let i = 0; i <= 8 && ok; i++) for (let j = 0; j <= 6 && ok; j++) { const q = P(-it.w / 2 + (it.w * i) / 8, 0.04 + (it.d * j) / 6); ok = !isWall(q[0], q[1]); }
      // the whole back must really stand against the wall
      for (const s of [-it.w / 2 + 0.05, it.w / 2 - 0.05]) { const q = P(s, -0.12); ok &&= isWall(q[0], q[1]); }
      if (!ok || placed.some((p) => hits(r, grow(p, 0.05))) || clear.some((p) => hits(r, p)) || grid.cutOff([...walls, ...placed, r]) > grid.cutOff([...walls, ...placed]) + SLIVER) continue;
      placed.push(r);
      const g = new THREE.Group(), mid = P(0, 0.04 + it.d / 2);
      g.position.set(mid[0], 0.04, mid[1]); g.rotation.y = Math.atan2(-dir[0], -dir[1]);
      it.build(g, accent, timber);
      frame.add(g);
      lsolid(r, Math.max(0.75, it.h));
      const name = STORAGE.get(it);
      if (name) cupboards.push({ name, ring: [toPlan([r[0], r[1]]), toPlan([r[2], r[1]]), toPlan([r[2], r[3]]), toPlan([r[0], r[3]])] });
      return toPlan(mid);
    }
    return null;
  };
  /** when no furniture fits: a flat screen hung on a wall, facing into the room */
  const mount = (cells: Pt[], material: THREE.Material | undefined, w: number): Pt => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const c = pick(cells), dir = pick<Pt>([[1, 0], [-1, 0], [0, 1], [0, -1]]);
      let t = 0;
      while (t < 25 && !isWall(c[0] + dir[0] * t, c[1] + dir[1] * t)) t += 0.03;
      const at: Pt = [c[0] + dir[0] * (t - 0.04), c[1] + dir[1] * (t - 0.04)], side: Pt = [dir[1], -dir[0]];
      const flat = [-w / 2, 0, w / 2].every((s) => isWall(at[0] + side[0] * s + dir[0] * 0.1, at[1] + side[1] * s + dir[1] * 0.1) && !isWall(at[0] + side[0] * s - dir[0] * 0.1, at[1] + side[1] * s - dir[1] * 0.1));
      if (attempt < 150 && (!flat || placed.some((r) => hits([at[0] - 0.3, at[1] - 0.3, at[0] + 0.3, at[1] + 0.3], r)))) continue;
      const s = screenPlane(w, (w * 9) / 16, material); s.position.set(at[0], 1.55, at[1]); s.rotation.y = Math.atan2(-dir[0], -dir[1]); frame.add(s);
      return toPlan(at);
    }
    return toPlan(cells[0]);
  };
  const rooms = grid.rooms([...walls, ...gaps]);
  const types = roomTypes(rooms.length);
  const lamps: Pt[] = [];
  // the lift comes up near the middle of the first room: keep that spot free
  const first = rooms[0] ?? [entry];
  const middle = (cells: Pt[]): Pt => [cells.reduce((a, p) => a + p[0], 0) / cells.length, cells.reduce((a, p) => a + p[1], 0) / cells.length];
  const nearest = (cells: Pt[], to: Pt) => cells.reduce((a, b) => (Math.hypot(b[0] - to[0], b[1] - to[1]) < Math.hypot(a[0] - to[0], a[1] - to[1]) ? b : a));
  const lift = nearest(grid.reachable(walls), middle(first));
  clear.push([lift[0] - 0.7, lift[1] - 0.7, lift[0] + 0.7, lift[1] + 0.7]);
  let computer: Pt | null = null, tv: Pt | null = null;
  rooms.forEach((cells, i) => {
    const cx = cells.reduce((a, p) => a + p[0], 0) / cells.length, cy = cells.reduce((a, p) => a + p[1], 0) / cells.length;
    lamps.push([cx, cy]);
    block(frame, 0.5, 0.06, 0.5, mat(0xfff0cc, 1.4), cx, H - 0.04, cy);
    if (types[i] !== 'bathroom') block(frame, rand(1.2, 2), 0.012, rand(1, 1.6), mat(pick([accent, 0xb7a58c, 0x8f8a82])), cx, 0.047, cy);
    // every house gets a TV and a computer in the first room
    const wanted = ROOMS[types[i]] ?? ROOMS.bedroom;
    for (const name of i ? wanted : [...new Set<ItemName>(['tv', 'desk', ...wanted])]) {
      const at = place(ITEMS[name], cells);
      if (name === 'tv') tv ??= at;
      if (name === 'desk') computer ??= at;
    }
    // a window on the inner face of an outer wall in every room
    const near = edges.filter((e) => e.l > 1.8 && !(e.a === de.a && e.b === de.b))
      .map((e) => ({ e, s: Math.max(0.8, Math.min(e.l - 0.8, ((toPlan([cx, cy])[0] - e.a[0]) * (e.b[0] - e.a[0]) + (toPlan([cx, cy])[1] - e.a[1]) * (e.b[1] - e.a[1])) / e.l)) }))
      .map((o) => { const q = span(o.e, o.s, o.s, WALL + 0.4, 0).mid; return { ...o, d: Math.hypot(q[0] - toPlan([cx, cy])[0], q[1] - toPlan([cx, cy])[1]) }; })
      .sort((a, b) => a.d - b.d)[0];
    if (near) for (const depth of [-0.02, WALL]) {             // same window outside and inside
      slab(shell, near.e, near.s - 0.62, near.s + 0.62, 0.98, 2.22, depth, 0.02, mat(0x2b2e33));
      slab(shell, near.e, near.s - 0.55, near.s + 0.55, 1.05, 2.15, depth < 0 ? depth - 0.008 : depth + 0.008, 0.02, mat(depth < 0 ? 0x2a3440 : 0xbfdcee, depth < 0 ? 0 : 0.55, 0.15));
    }
  });

  const xy = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length] as Pt, [0, 0] as Pt);
  const home = new Home(id, ring, xy, dp, gz, leaf, swing, doorSolid, lock, inner);
  home.lift = toPlan(lift);
  home.cupboards = cupboards;
  home.tv = tv ?? mount(first, undefined, 1.2);
  home.computer = computer ?? mount(first, monitor.material, 0.7);
  home.lamps = lamps.map((p) => { const [x, y] = toPlan(p); return new THREE.Vector3(x, gz + eaveH - 0.3, y); });
  // loot: a spot you can walk to, nearest the middle of the second largest room (the largest is where you come in)
  const room = rooms[1] ?? rooms[0] ?? [entry];
  const mx = room.reduce((a, p) => a + p[0], 0) / room.length, my = room.reduce((a, p) => a + p[1], 0) / room.length;
  const spot = nearest(grid.reachable([...walls, ...placed]).filter((p) => Math.hypot(p[0] - lift[0], p[1] - lift[1]) > 1.3), [mx, my]);
  const [lx, ly] = toPlan(spot);
  home.loot.set(lx, gz, ly);
  return { home, skip: door.feature };
}
