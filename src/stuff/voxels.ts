import * as THREE from 'three';
import { solidFromRect, type Solid, type World } from '../physics';
import type { Rect } from '../types';

/**
 * Your creation: coloured blocks on a grid. The same blocks show up in the mini-world (the 6 m cube) and, unfolded,
 * out on the plot, where it can grow past the 6 m. Saved in the browser.
 */
export const BLOCK = 0.5;
export const BOX = 12;                                    // the mini-world is 12 × 12 × 12 blocks = 6 m
export const LO = -6, HI = 18, UP = 20;                   // outside, the creation may spread this far (x, z and height)
export const TYPES: { name: string; color: number; glow?: number; see?: boolean }[] = [
  { name: 'Grass', color: 0x5f9e3f }, { name: 'Stone', color: 0x8d8a85 }, { name: 'Wood', color: 0x9a6b3a },
  { name: 'Brick', color: 0xb0503a }, { name: 'White', color: 0xf2efe8 }, { name: 'Blue', color: 0x3f74b8 },
  { name: 'Yellow', color: 0xe8c23a }, { name: 'Glass', color: 0xbfe6f5, see: true }, { name: 'Lamp', color: 0xffe2a0, glow: 1.4 },
];
const STORE = 'dom3d.build';

export class Voxels {
  /** "x,y,z" (y is up) → index into TYPES */
  blocks = new Map<string, number>();
  private listeners: (() => void)[] = [];

  constructor() {
    try {
      for (const [k, v] of JSON.parse(localStorage.getItem(STORE) ?? '[]') as [string, number][]) if (TYPES[v]) this.blocks.set(k, v);
    } catch { /* a damaged save is simply dropped */ }
  }

  get(x: number, y: number, z: number) { return this.blocks.get(`${x},${y},${z}`); }
  set(x: number, y: number, z: number, type: number | null) {
    if (x < LO || x >= HI || z < LO || z >= HI || y < 0 || y >= UP) return false;
    const k = `${x},${y},${z}`;
    if (type === null) { if (!this.blocks.delete(k)) return false; } else this.blocks.set(k, type);
    this.changed();
    return true;
  }
  clear() { this.blocks.clear(); this.changed(); }
  onChange(f: () => void) { this.listeners.push(f); }
  private changed() {
    try { localStorage.setItem(STORE, JSON.stringify([...this.blocks])); } catch { /* private mode */ }
    for (const f of this.listeners) f();
  }
}

const cube = new THREE.BoxGeometry(BLOCK, BLOCK, BLOCK);
const materials = TYPES.map((t) => new THREE.MeshStandardMaterial({
  color: t.color, roughness: 0.8, emissive: t.color, emissiveIntensity: t.glow ?? 0.05, transparent: !!t.see, opacity: t.see ? 0.45 : 1,
}));
const edges = new THREE.EdgesGeometry(cube);
const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 });

export interface Target { cell: [number, number, number]; place: [number, number, number] | null }

/** One place where the creation stands: meshes, collision and aiming. `origin` = plan position of block (0, 0). */
export class VoxelView {
  readonly group = new THREE.Group();
  origin: [number, number] = [0, 0];
  floor = 0;
  shown = false;
  private solids: Solid[] = [];

  constructor(private data: Voxels, private world: World, private inBox: boolean) {
    data.onChange(() => this.rebuild());
  }

  inside(x: number, y: number, z: number) {
    const [lo, hi, up] = this.inBox ? [0, BOX, BOX] : [LO, HI, UP];
    return x >= lo && x < hi && z >= lo && z < hi && y >= 0 && y < up;
  }

  show(origin: [number, number], floor: number) { this.origin = origin; this.floor = floor; this.shown = true; this.rebuild(); }
  hide() { this.shown = false; this.rebuild(); }

  rebuild() {
    this.group.clear();
    if (this.solids.length) { const old = new Set(this.solids); this.world.solids = this.world.solids.filter((s) => !old.has(s)); this.solids = []; }
    if (!this.shown) return;
    const [ox, oy] = this.origin;
    for (const [k, type] of this.data.blocks) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.inside(x, y, z)) continue;
      const m = new THREE.Mesh(cube, materials[type]);
      m.position.set(ox + (x + 0.5) * BLOCK, this.floor + (y + 0.5) * BLOCK, oy + (z + 0.5) * BLOCK);
      m.castShadow = !TYPES[type].see; m.receiveShadow = true;
      m.add(new THREE.LineSegments(edges, edgeMat));
      this.group.add(m);
      const r: Rect = [ox + x * BLOCK, oy + z * BLOCK, ox + (x + 1) * BLOCK, oy + (z + 1) * BLOCK];
      this.solids.push(solidFromRect(r, this.floor + y * BLOCK, this.floor + (y + 1) * BLOCK, 'build'));
    }
    this.world.solids.push(...this.solids);
  }

  /** walk the grid along the view ray: the first block or the floor, and the empty cell in front of it */
  aim(from: THREE.Vector3, dir: THREE.Vector3, reach = 5): Target | null {
    if (!this.shown) return null;
    let prev: [number, number, number] | null = null;
    for (let t = 0; t < reach; t += 0.02) {
      const x = Math.floor((from.x + dir.x * t - this.origin[0]) / BLOCK), y = Math.floor((from.y + dir.y * t - this.floor) / BLOCK), z = Math.floor((from.z + dir.z * t - this.origin[1]) / BLOCK);
      if (y < 0) return prev && this.inside(...prev) ? { cell: [x, y, z], place: prev } : null;       // the floor
      if (this.inside(x, y, z) && this.data.get(x, y, z) !== undefined) return { cell: [x, y, z], place: prev && this.inside(...prev) ? prev : null };
      prev = [x, y, z];
    }
    return null;
  }

  /** would a block in this cell overlap a body of radius r standing at (px, py)? */
  overlaps([x, y, z]: [number, number, number], px: number, py: number, feet: number, height: number) {
    const x0 = this.origin[0] + x * BLOCK, y0 = this.origin[1] + z * BLOCK, z0 = this.floor + y * BLOCK;
    return px > x0 - 0.25 && px < x0 + BLOCK + 0.25 && py > y0 - 0.25 && py < y0 + BLOCK + 0.25 && z0 < feet + height && z0 + BLOCK > feet + 0.4;
  }
}
