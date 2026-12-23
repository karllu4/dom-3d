import * as THREE from 'three';
import { World, solidFromRect } from '../physics';
import { BLOCK, BOX } from './voxels';

/** The mini-world: a 6 × 6 m meadow far from the house, with dogs, cats, chickens and rabbits. No monsters. */
export const MINI = { x: 200, y: 3, size: BOX * BLOCK };     // plan position of its (0, 0) corner

type Species = 'dog' | 'cat' | 'chicken' | 'rabbit';
const VOICE: Record<Species, string> = { dog: 'Woof! The dog wags its tail', cat: 'Purrr… the cat leans into your hand', chicken: 'Cluck cluck!', rabbit: 'The rabbit twitches its nose' };

interface Animal { kind: Species; group: THREE.Group; legs: THREE.Object3D[]; heading: number; wait: number; walk: number; speed: number; t: number; hop: number }

function model(kind: Species, color: number) {
  const g = new THREE.Group(), legs: THREE.Object3D[] = [];
  const M = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
  const fur = M(color), dark = M(0x2a211c), white = M(0xf4f0e8), orange = M(0xe8962f), red = M(0xc7362c);
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, p: THREE.Object3D = g) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; p.add(o); return o; };
  const leg = (x: number, z: number, h: number, w: number, m: THREE.Material) => { const p = new THREE.Group(); p.position.set(x, h, z); g.add(p); box(w, h, w, m, 0, -h / 2, 0, p); legs.push(p); };
  if (kind === 'chicken') {
    box(0.2, 0.18, 0.26, fur, 0, 0.23, 0); box(0.06, 0.14, 0.08, fur, 0, 0.3, -0.16);
    box(0.11, 0.14, 0.11, fur, 0, 0.39, 0.13); box(0.05, 0.035, 0.07, orange, 0, 0.38, 0.22); box(0.025, 0.05, 0.08, red, 0, 0.485, 0.13);
    for (const s of [-1, 1]) { box(0.015, 0.02, 0.02, dark, s * 0.058, 0.41, 0.15); leg(s * 0.05, 0, 0.14, 0.025, orange); }
  } else {
    const k = kind === 'dog' ? 1 : kind === 'cat' ? 0.75 : 0.6;
    box(0.26 * k, 0.24 * k, 0.5 * k, fur, 0, 0.36 * k, 0);
    box(0.24 * k, 0.22 * k, 0.22 * k, fur, 0, 0.55 * k, 0.29 * k);
    box(0.12 * k, 0.09 * k, 0.1 * k, kind === 'dog' ? white : fur, 0, 0.51 * k, 0.43 * k); box(0.04 * k, 0.03 * k, 0.02 * k, dark, 0, 0.54 * k, 0.49 * k);
    for (const s of [-1, 1]) {
      box(0.035 * k, 0.04 * k, 0.02 * k, dark, s * 0.065 * k, 0.6 * k, 0.405 * k);
      if (kind === 'dog') box(0.05 * k, 0.16 * k, 0.1 * k, dark, s * 0.145 * k, 0.56 * k, 0.28 * k);
      else box(0.06 * k, (kind === 'rabbit' ? 0.3 : 0.1) * k, 0.04 * k, fur, s * 0.08 * k, (kind === 'rabbit' ? 0.8 : 0.71) * k, 0.27 * k);
      for (const z of [-0.18, 0.18]) leg(s * 0.09 * k, z * k, 0.25 * k, 0.07 * k, fur);
    }
    if (kind === 'rabbit') box(0.1 * k, 0.1 * k, 0.08 * k, white, 0, 0.42 * k, -0.28 * k);
    else box(0.05 * k, 0.05 * k, 0.3 * k, fur, 0, (kind === 'cat' ? 0.55 : 0.46) * k, -0.34 * k).rotation.x = kind === 'cat' ? 0.8 : 0.5;
  }
  return { g, legs };
}

export class MiniWorld {
  readonly group = new THREE.Group();
  readonly world = new World();
  private animals: Animal[] = [];

  constructor(public floor: number) {
    const { x, y, size } = MINI;
    this.group.visible = false; this.group.name = 'miniworld';
    const M = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 });
    const box = (w: number, h: number, d: number, m: THREE.Material, px: number, py: number, pz: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(px, py, pz); o.receiveShadow = true; this.group.add(o); return o; };
    box(size, 0.3, size, M(0x6fae48), x + size / 2, floor - 0.15, y + size / 2);
    box(size, 0.6, size, M(0x6b4a2c), x + size / 2, floor - 0.6, y + size / 2);
    this.world.solids.push(solidFromRect([x, y, x + size, y + size], floor - 0.3, floor, 'floor'));
    // a fence, and invisible walls so nobody can step off the edge
    const post = M(0xa9815a);
    for (const [a, b] of [[[0, 0], [1, 0]], [[1, 0], [1, 1]], [[1, 1], [0, 1]], [[0, 1], [0, 0]]]) {
      for (let i = 0; i < 6; i++) { const t = i / 6; box(0.08, 0.5, 0.08, post, x + (a[0] + (b[0] - a[0]) * t) * size, floor + 0.25, y + (a[1] + (b[1] - a[1]) * t) * size); }
      box(a[1] === b[1] ? size : 0.04, 0.05, a[0] === b[0] ? size : 0.04, post, x + ((a[0] + b[0]) / 2) * size, floor + 0.4, y + ((a[1] + b[1]) / 2) * size);
    }
    const T = 0.5, top = floor + 40;
    for (const r of [[x - T, y - T, x + size + T, y], [x - T, y + size, x + size + T, y + size + T], [x - T, y, x, y + size], [x + size, y, x + size + T, y + size]] as const) this.world.solids.push(solidFromRect([...r], floor - 1, top, 'fence'));
    const who: [Species, number][] = [['dog', 0xc9803c], ['dog', 0xeee6d8], ['cat', 0x8a8a90], ['cat', 0xd9873a], ['chicken', 0xf2efe6], ['chicken', 0xb06a34], ['chicken', 0x33302c], ['rabbit', 0xcdbfae]];
    who.forEach(([kind, color], i) => {
      const { g, legs } = model(kind, color);
      g.position.set(x + 0.8 + (i % 4) * 1.45, floor, y + (i < 4 ? 1 : 4.6));
      this.group.add(g);
      this.animals.push({ kind, group: g, legs, heading: Math.random() * 6.28, wait: Math.random() * 3, walk: 0, speed: kind === 'chicken' ? 0.45 : kind === 'cat' ? 0.55 : 0.75, t: Math.random() * 9, hop: kind === 'rabbit' ? 0.12 : 0 });
    });
  }

  update(dt: number) {
    dt = Math.min(dt, 0.1);
    for (const a of this.animals) {
      const p = a.group.position;
      a.t += dt;
      // a block placed on top of an animal: it climbs out onto it
      const under = this.world.groundAt(p.x, p.z, p.y + 0.3);
      if (a.walk > 0) {
        a.walk -= dt;
        const pos = { x: p.x + Math.sin(a.heading) * a.speed * dt, y: p.z + Math.cos(a.heading) * a.speed * dt };
        const want = { ...pos };
        this.world.resolve(pos, 0.2, p.y, 0.6);
        if (Math.hypot(pos.x - want.x, pos.y - want.y) > 0.001) a.heading += 1.5 + Math.random();
        p.x = pos.x; p.z = pos.y;
      } else if ((a.wait -= dt) <= 0) { a.walk = 0.8 + Math.random() * 2.5; a.wait = 0.5 + Math.random() * 3; a.heading += (Math.random() - 0.5) * 3; }
      const floor = Number.isFinite(under) ? under : this.floor;
      p.y = floor + (a.walk > 0 ? Math.abs(Math.sin(a.t * 8)) * a.hop : 0);
      a.group.rotation.y = a.heading;
      a.legs.forEach((l, i) => { l.rotation.x = a.walk > 0 ? Math.sin(a.t * 9 + (i % 2) * Math.PI) * 0.5 : 0; });
    }
  }

  /** the animal you are looking at, if it is within reach: what it says when you pet it */
  pet(from: THREE.Vector3, dir: THREE.Vector3): string | null {
    for (const a of this.animals) {
      const c = a.group.position.clone(); c.y += 0.3; c.sub(from);
      const d = c.length();
      if (d < 3 && c.normalize().angleTo(dir) < 0.3 / Math.max(0.6, d)) { a.walk = 0; a.wait = 2; a.heading = Math.atan2(-dir.x, -dir.z); return VOICE[a.kind]; }
    }
    return null;
  }
}
