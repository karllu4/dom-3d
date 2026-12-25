import * as THREE from 'three';
import type { Pt, Rect } from './types';
import { World, solidFromRect, type Solid } from './physics';
import { monitor, screenPlane } from './screens';

/**
 * The level under the plot: a great hall, a treasure room, a mine and tunnels to a lift under every house.
 * It has its own collision World, so nothing down here can get in the way of anything on the surface.
 * Plan coordinates are the same as above ground; the floor is DEPTH below the lawn.
 */
export const DEPTH = 4.5, HEIGHT = 3.2;
const X0 = -110, Y0 = -160, NX = 215, NY = 275;          // 1 m cells covering every house

const HALL: Rect = [-6, -6, 18, 22];
const TREASURE: Rect = [-18, 0, -8, 12];
const MINE: Rect = [20, -2, 34, 16];
const ROCKS: Rect = [23, -2, 34, 16];
const DOORS: Rect[] = [[-8, 5, -6, 8], [18, 5, 20, 8]];   // hall -> treasure, hall -> mine

export type Ore = 'stone' | 'iron' | 'gold' | 'diamond' | 'ruby' | 'emerald' | 'platinum' | 'silver' | 'quartz';
/** what goes into the safe once you own the diamond pickaxe */
export const TREASURES: Ore[] = ['gold', 'diamond', 'ruby', 'emerald', 'platinum', 'silver', 'quartz'];
export const ORE_COLOR: Record<Ore, number> = { stone: 0x8d857c, iron: 0xd99a6c, gold: 0xffd23a, diamond: 0x7ff4ff, ruby: 0xff1f4d, emerald: 0x22e070, platinum: 0xc4d2ff, silver: 0xf2f4f8, quartz: 0xffc8f0 };
export const ORE_LABEL = (o: Ore) => (o === 'diamond' ? 'Diamonds' : o === 'ruby' ? 'Rubies' : o === 'emerald' ? 'Emeralds' : o[0].toUpperCase() + o.slice(1));

/** one nugget, bar, gem or crystal */
function oreShape(ore: Ore) {
  if (ore === 'gold' || ore === 'silver' || ore === 'platinum') return new THREE.BoxGeometry(0.17, 0.07, 0.09);
  if (ore === 'emerald') return new THREE.CylinderGeometry(0.055, 0.055, 0.13, 6);
  if (ore === 'quartz') return new THREE.ConeGeometry(0.055, 0.22, 6);
  return new THREE.OctahedronGeometry(ore === 'ruby' ? 0.075 : 0.085);
}
interface Rock { ore: Ore; hp: number; max: number; solid: Solid; mesh: THREE.InstancedMesh; index: number }

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function texture(draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  draw(c.getContext('2d')!, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  return t;
}
const marble = (base: string, vein: string) => texture((g, s) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  g.strokeStyle = vein;
  for (let i = 0; i < 9; i++) {
    g.lineWidth = rnd(0.5, 2); g.globalAlpha = rnd(0.2, 0.6); g.beginPath();
    let x = rnd(0, s), y = rnd(0, s); g.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += rnd(-10, 28); y += rnd(-22, 22); g.lineTo(x, y); }
    g.stroke();
  }
  g.globalAlpha = 1; g.strokeStyle = '#b9933f'; g.lineWidth = 2; g.strokeRect(0, 0, s, s);
});
const speckled = (base: string, spots: string | null) => texture((g, s) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 260; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,.18)' : 'rgba(255,255,255,.12)'; g.fillRect(rnd(0, s), rnd(0, s), rnd(3, 9), rnd(3, 9)); }
  if (spots) for (let i = 0; i < 16; i++) { g.fillStyle = spots; g.fillRect(rnd(8, s - 24), rnd(8, s - 24), rnd(7, 16), rnd(7, 16)); }
  g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 4; g.strokeRect(0, 0, s, s);
});

export interface Lift { at: Pt; name: string }

export class Underground {
  readonly group = new THREE.Group();
  readonly world = new World();
  readonly lamps: THREE.Vector3[] = [];
  /** wall spots for a TV at the foot of each lift: position on the wall, facing angle */
  readonly tvs: Pt[] = [];
  readonly floorY: number;
  private open = new Uint8Array(NX * NY);
  private rocks = new Map<THREE.InstancedMesh, Rock[]>();
  private map = document.createElement('canvas');
  private treasure: { ore: 'gold' | 'diamond'; mesh: THREE.InstancedMesh }[] = [];
  private safeDoor = new THREE.Group();
  private safeItems = new Map<Ore, THREE.InstancedMesh>();
  private safeSign = document.createElement('canvas');
  private safeSignTex = new THREE.CanvasTexture(this.safeSign);
  safeOpen = false;
  /** your backpack, shown while you keep it in the safe */
  readonly backpack = new THREE.Group();
  private bounds: Rect = [0, 0, 1, 1];

  constructor(groundZ: number, private lifts: Lift[]) {
    this.floorY = groundZ - DEPTH;
    this.group.name = 'underground';
    this.world.solids.push(solidFromRect([X0, Y0, X0 + NX, Y0 + NY], this.floorY - 1, this.floorY, 'floor'));
    this.dig();
    this.shell();
    this.hall();
    this.treasureRoom();
    this.mine();
    for (const l of lifts) this.liftPad(l);
    this.drawPlan();
  }

  // ---------- layout
  private idx(x: number, y: number) { return (Math.floor(y) - Y0) * NX + (Math.floor(x) - X0); }
  isOpen(x: number, y: number) { return this.open[this.idx(x, y)] === 1; }
  private carve([x0, y0, x1, y1]: Rect) { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.open[this.idx(x, y)] = 1; }

  private dig() {
    for (const r of [HALL, TREASURE, MINE, ...DOORS]) this.carve(r);
    // tunnels: from what is already dug to the nearest lift first, so later ones branch off earlier ones
    const todo = this.lifts.map((l) => [Math.round(l.at[0]), Math.round(l.at[1])] as Pt)
      .sort((a, b) => Math.hypot(a[0] - 6, a[1] - 8) - Math.hypot(b[0] - 6, b[1] - 8));
    const off = new Uint8Array(NX * NY);                  // tunnels keep clear of the treasure room and the mine
    for (const [x0, y0, x1, y1] of [TREASURE, MINE]) for (let y = y0 - 3; y < y1 + 3; y++) for (let x = x0 - 3; x < x1 + 3; x++) off[this.idx(x, y)] = 1;
    for (const [x, y] of todo) {
      const room: Rect = [x - 3, y - 3, x + 3, y + 3];
      if (this.lifts.length && !(x > HALL[0] && x < HALL[2] && y > HALL[1] && y < HALL[3])) { this.tunnel([x, y], off); this.carve(room); }
    }
  }

  /** shortest path (turning costs extra, so tunnels run straight) from `from` to anything already dug; 3 m wide */
  private tunnel(from: Pt, off: Uint8Array) {
    const STEPS = [1, -1, NX, -NX], TURN = 6;
    const cost = new Float64Array(NX * NY * 4).fill(Infinity), back = new Int32Array(NX * NY * 4).fill(-1);
    const buckets: number[][] = [];
    const push = (s: number, c: number, prev: number) => { if (c >= cost[s]) return; cost[s] = c; back[s] = prev; (buckets[c] ??= []).push(s); };
    const start = this.idx(from[0], from[1]);
    for (let d = 0; d < 4; d++) push(start * 4 + d, 0, -1);
    let end = -1;
    for (let c = 0; c < buckets.length && end < 0; c++) for (const s of buckets[c] ?? []) {
      if (cost[s] !== c) continue;
      const cell = s >> 2, d = s & 3;
      if (this.open[cell] && !off[cell]) { end = s; break; }
      for (let e = 0; e < 4; e++) {
        const n = cell + STEPS[e], x = n % NX, y = Math.floor(n / NX);
        if (x < 2 || x > NX - 3 || y < 2 || y > NY - 3 || off[n] || (e ^ d) === 1) continue;
        push(n * 4 + e, c + 1 + (e === d ? 0 : TURN), s);
      }
    }
    for (let s = end; s >= 0; s = back[s]) {
      const cell = s >> 2;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) this.open[cell + dy * NX + dx] = 1;
    }
  }

  // ---------- floors, ceilings, panelled walls
  private instances(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], parent: THREE.Object3D = this.group) {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((x, i) => m.setMatrixAt(i, x));
    m.frustumCulled = false;
    parent.add(m);
    return m;
  }

  private shell() {
    const y = this.floorY;
    const at = (x: number, h: number, z: number, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, h, z);
    const floor: THREE.Matrix4[] = [], ceil: THREE.Matrix4[] = [], rough: THREE.Matrix4[] = [], walls: THREE.Matrix4[] = [], rocky: THREE.Matrix4[] = [], trim: THREE.Matrix4[] = [], sconce: THREE.Matrix4[] = [];
    const inMine = (x: number, z: number) => x >= MINE[0] && x < MINE[2] && z >= MINE[1] && z < MINE[3];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) if (this.open[j * NX + i]) {
      const x = X0 + i + 0.5, z = Y0 + j + 0.5;
      (inMine(x, z) ? rough : floor).push(at(x, y, z));
      ceil.push(at(x, y + HEIGHT, z));
    }
    // wall faces: one per metre of boundary; straight runs become one solid each
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const alongX = dz !== 0;
      for (let a = 1; a < (alongX ? NY : NX) - 1; a++) {
        let from = -1;
        for (let b = 1; b < (alongX ? NX : NY); b++) {
          const i = alongX ? b : a, j = alongX ? a : b;
          const edge = this.open[j * NX + i] === 1 && this.open[(j + dz) * NX + i + dx] === 0;
          if (edge) {
            if (from < 0) from = b;
            const x = X0 + i + 0.5 + dx * 0.56, z = Y0 + j + 0.5 + dz * 0.56, ry = alongX ? 0 : Math.PI / 2;
            const mine = inMine(X0 + i + 0.5, Y0 + j + 0.5);
            (mine ? rocky : walls).push(at(x, y + HEIGHT / 2, z, ry));
            if (!mine) for (const h of [0.06, 1.0, HEIGHT - 0.06]) trim.push(at(x - dx * 0.07, y + h, z - dz * 0.07, ry));
            if (!mine && b % 7 === 3) {
              sconce.push(at(x - dx * 0.12, y + 2.2, z - dz * 0.12, ry));
              this.lamps.push(new THREE.Vector3(x - dx * 0.6, y + 2.3, z - dz * 0.6));
            }
          } else if (from >= 0) {
            const side = (alongX ? Y0 : X0) + a + 0.5 + (alongX ? dz : dx) * 0.75;
            const s0 = (alongX ? X0 : Y0) + from, s1 = (alongX ? X0 : Y0) + b;
            this.world.solids.push(solidFromRect(alongX ? [s0, side - 0.25, s1, side + 0.25] : [side - 0.25, s0, side + 0.25, s1], y, y + HEIGHT, 'wall'));
            from = -1;
          }
        }
      }
    }
    const plane = (up: boolean) => new THREE.PlaneGeometry(1, 1).rotateX(up ? -Math.PI / 2 : Math.PI / 2);
    this.instances(plane(true), new THREE.MeshStandardMaterial({ map: marble('#e9e2d2', '#8a8170'), roughness: 0.15, metalness: 0.1 }), floor);
    this.instances(plane(true), new THREE.MeshStandardMaterial({ map: speckled('#5a544c', null), roughness: 1 }), rough);
    this.instances(plane(false), new THREE.MeshStandardMaterial({ color: 0xefe6d4, emissive: 0x3a3226, roughness: 0.9 }), ceil);
    const walnut = texture((g, s) => { g.fillStyle = '#4a2c1c'; g.fillRect(0, 0, s, s); for (let x = 0; x < s; x += 3) { g.fillStyle = `rgba(0,0,0,${rnd(0, 0.3)})`; g.fillRect(x, 0, 2, s); } g.strokeStyle = '#2a170d'; g.lineWidth = 7; g.strokeRect(10, 10, s - 20, s - 20); });
    this.instances(new THREE.BoxGeometry(1.0, HEIGHT, 0.12), new THREE.MeshStandardMaterial({ map: walnut, roughness: 0.45, emissive: 0x1a0d06 }), walls);
    this.instances(new THREE.BoxGeometry(1.0, HEIGHT, 0.12), new THREE.MeshStandardMaterial({ map: speckled('#565049', null), roughness: 1 }), rocky);
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9ad3c, metalness: 0.8, roughness: 0.3, emissive: 0x4a3608 });
    this.instances(new THREE.BoxGeometry(1.0, 0.07, 0.05), gold, trim);
    this.instances(new THREE.BoxGeometry(0.22, 0.34, 0.12), new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffc870, emissiveIntensity: 1.6 }), sconce);
  }

  // ---------- furnishing helpers
  private mat(color: number, extra: THREE.MeshStandardMaterialParameters = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...extra }); }
  private gold = this.mat(0xd9ad3c, { metalness: 0.8, roughness: 0.3, emissive: 0x4a3608 });
  /** box from plan (x, y), sitting `h0` above the floor */
  box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, h0 = 0, solid = false) {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, this.floorY + h0 + h / 2, y);
    this.group.add(o);
    if (solid) this.world.solids.push(solidFromRect([x - w / 2, y - d / 2, x + w / 2, y + d / 2], this.floorY, this.floorY + Math.max(0.6, h0 + h), 'furniture'));
    return o;
  }

  private sign(text: string, x: number, y: number, h: number, w = 2) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#1c130a'; g.fillRect(0, 0, 512, 96); g.strokeStyle = '#d9ad3c'; g.lineWidth = 6; g.strokeRect(4, 4, 504, 88);
    g.fillStyle = '#f4d98c'; g.font = '600 44px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 50, 480);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t }));
    s.scale.set(w, (w * 96) / 512, 1); s.position.set(x, this.floorY + h, y);
    this.group.add(s);
  }

  private chandelier(x: number, y: number) {
    const top = this.floorY + HEIGHT;
    const crystal = this.mat(0xfff3d6, { emissive: 0xffd58a, emissiveIntensity: 1.3 });
    for (const [r, drop] of [[0.75, 0.45], [0.42, 0.66]]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 8, 32).rotateX(Math.PI / 2), this.gold);
      ring.position.set(x, top - drop, y); this.group.add(ring);
      for (let i = 0; i < 10; i++) {
        const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), crystal);
        c.scale.y = 1.7; c.position.set(x + Math.cos(i * 0.628) * r, top - drop - 0.1, y + Math.sin(i * 0.628) * r); this.group.add(c);
      }
    }
    this.lamps.push(new THREE.Vector3(x, top - 0.8, y));
  }

  private hall() {
    const white = this.mat(0xf0ead9, { map: marble('#f4efe2', '#9b907c'), roughness: 0.2 }), red = this.mat(0x7a1420, { roughness: 0.95 });
    for (const x of [0, 12]) for (const y of [2, 15]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, HEIGHT, 24), white); c.position.set(x, this.floorY + HEIGHT / 2, y); this.group.add(c);
      for (const h of [0, HEIGHT - 0.18]) this.box(0.95, 0.18, 0.95, this.gold, x, y, h);
      this.world.solids.push(solidFromRect([x - 0.4, y - 0.4, x + 0.4, y + 0.4], this.floorY, this.floorY + HEIGHT, 'post'));
    }
    for (const [x, y] of [[6, 1], [6, 9], [6, 17]]) this.chandelier(x, y);
    this.box(3, 0.015, 26, red, 6, 8);
    this.box(14, 0.015, 3, red, 6, 6.5, 0.002);
    // cinema: sofas facing the screen wall, and a second screen on the far wall
    const velvet = this.mat(0x1f4d46, { roughness: 0.9 });
    for (const x of [3.2, 8.8]) {
      this.box(2.6, 0.42, 1.0, velvet, x, -1.4, 0, true);
      this.box(2.6, 0.5, 0.25, velvet, x, -0.95, 0.42);
      for (const s of [-1, 1]) this.box(0.25, 0.25, 1.0, this.gold, x + s * 1.3, -1.4, 0.42);
    }
    this.box(1.2, 0.4, 0.7, this.mat(0x2a170d), 6, -2.6, 0, true);
    // computer desks on the west wall
    for (const y of [11.5, 14, 17]) {
      this.box(0.8, 0.75, 1.7, this.mat(0x2a170d), -5.55, y, 0, true);
      this.box(0.05, 0.5, 0.86, this.mat(0x111114), -5.62, y, 0.86);
      const s = screenPlane(0.8, 0.45, monitor.material); s.rotation.y = Math.PI / 2; s.position.set(-5.58, this.floorY + 1.11, y); this.group.add(s);
      this.box(0.25, 0.03, 0.6, this.mat(0x222226), -5.3, y, 0.75);
    }
    // a bar in the far corner
    this.box(3.4, 1.05, 0.6, this.mat(0x2a170d), 15, 19.6, 0, true);
    this.box(3.6, 0.06, 0.75, this.gold, 15, 19.6, 1.05);
    for (let i = 0; i < 4; i++) this.box(0.34, 0.75, 0.34, red, 13.8 + i * 0.8, 18.8, 0, true);
    for (let i = 0; i < 14; i++) this.box(0.1, 0.34, 0.1, this.mat([0x2e6b3a, 0x8a2f1d, 0xc59a3d, 0x2b4a7a][i % 4], { metalness: 0.3, roughness: 0.2 }), 13.4 + i * 0.25, 21.6, 1.3);
    this.box(3.8, 0.06, 0.35, this.gold, 15, 21.6, 1.22);
    this.sign('TREASURY', -5.6, 6.5, 2.75, 1.8);
    this.sign('THE MINE', 17.6, 6.5, 2.75, 1.8);
    for (const y of [5, 8]) { this.box(0.25, HEIGHT, 0.25, this.gold, -6, y); this.box(0.3, HEIGHT, 0.3, this.mat(0x6b4a26), 18, y); }
  }

  private treasureRoom() {
    const [x0, y0, x1, y1] = TREASURE;
    const coin = new THREE.CylinderGeometry(0.09, 0.09, 0.025, 10);
    const heap = (cx: number, cy: number, r: number, h: number, n: number) => {
      const list: THREE.Matrix4[] = [];
      for (let i = 0; i < n; i++) {
        const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r;
        list.push(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rnd(-0.4, 0.4), 0, rnd(-0.4, 0.4))).setPosition(cx + Math.cos(a) * d, this.floorY + Math.random() * h * (1 - d / r) + 0.02, cy + Math.sin(a) * d));
      }
      this.world.solids.push(solidFromRect([cx - r * 0.6, cy - r * 0.6, cx + r * 0.6, cy + r * 0.6], this.floorY, this.floorY + 0.6, 'furniture'));
      return this.instances(coin, this.mat(0xf0c040, { metalness: 0.6, roughness: 0.3, emissive: 0x7a5a10 }), list);
    };
    heap(x0 + 1.8, y0 + 1.8, 1.6, 0.9, 700); heap(x0 + 1.8, y1 - 1.8, 1.6, 0.9, 700); heap(x1 - 1.4, y0 + 1.5, 0.9, 0.6, 250);
    // pedestal with a crown
    this.box(0.8, 1.0, 0.8, this.mat(0xf0ead9, { map: marble('#2a2530', '#d9d2e8'), roughness: 0.2 }), x0 + 5, y0 + 6, 0, true);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.16, 12, 1, true), this.gold);
    (crown.material as THREE.Material).side = THREE.DoubleSide;
    crown.position.set(x0 + 5, this.floorY + 1.12, y0 + 6); this.group.add(crown);
    for (let i = 0; i < 6; i++) { const p = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 6), this.gold); p.position.set(x0 + 5 + Math.cos(i * 1.047) * 0.22, this.floorY + 1.27, y0 + 6 + Math.sin(i * 1.047) * 0.22); this.group.add(p); }
    // a showcase for each of the other treasures along the south wall
    (['silver', 'platinum', 'ruby', 'emerald', 'quartz'] as Ore[]).forEach((ore, i) => {
      const x = x1 - 5.9 + i * 1.2, y = y1 - 0.65;
      this.box(0.8, 0.85, 0.8, this.mat(0x2a170d), x, y, 0, true);
      this.box(0.86, 0.04, 0.86, this.gold, x, y, 0.85);
      const m = this.gemMat(ore), geo = oreShape(ore);
      for (let k = 0; k < 14; k++) {
        const o = new THREE.Mesh(geo, m), a = k * 2.4, r = 0.03 + 0.022 * k;
        o.position.set(x + Math.cos(a) * r, this.floorY + 0.95 + (ore === 'quartz' ? 0.06 : 0) - r * 0.12, y + Math.sin(a) * r);
        o.rotation.set(ore === 'quartz' ? Math.sin(a) * r * 1.6 : 0, a, ore === 'quartz' ? -Math.cos(a) * r * 1.6 : 0);
        this.group.add(o);
      }
      this.sign(ORE_LABEL(ore), x, y + 0.2, 1.5, 0.9);
    });
    this.safe(x0, y0 + 6);
    // your own haul: empty until you mine
    for (const [ore, color, cy] of [['gold', 0xffc938, y0 + 4], ['diamond', 0x8ff4ff, y0 + 8]] as const) {
      this.box(1.4, 0.3, 1.4, this.mat(0x2a170d), x1 - 2, cy, 0, true);
      const list: THREE.Matrix4[] = [];
      for (let h = 0; h < 5; h++) for (let a = 0; a < 5 - h; a++) for (let b = 0; b < 5 - h; b++)
        list.push(new THREE.Matrix4().setPosition(x1 - 2 + (a - (4 - h) / 2) * 0.22, this.floorY + 0.38 + h * 0.15, cy + (b - (4 - h) / 2) * 0.22));
      const geo = ore === 'gold' ? new THREE.BoxGeometry(0.2, 0.13, 0.12) : new THREE.OctahedronGeometry(0.11);
      const m = this.instances(geo, this.mat(color, { emissive: color, emissiveIntensity: 0.35, metalness: 0.7, roughness: 0.2 }), list);
      m.count = 0;
      this.treasure.push({ ore, mesh: m });
    }
    this.sign('YOUR HAUL', x1 - 0.7, y0 + 6, 2.3, 1.8);
    this.chandelier((x0 + x1) / 2, (y0 + y1) / 2);
  }

  private gemMat(ore: Ore) {
    const c = ORE_COLOR[ore], metal = ore === 'gold' || ore === 'silver' || ore === 'platinum';
    return this.mat(c, { emissive: c, emissiveIntensity: metal ? 0.22 : 0.5, metalness: metal ? 0.85 : 0.2, roughness: metal ? 0.25 : 0.08, transparent: ore === 'quartz', opacity: ore === 'quartz' ? 0.75 : 1 });
  }

  /** the safe at the back of the vault: shelves behind a swinging steel door, the contents counted on the plate above */
  private safe(wall: number, y: number) {
    const steel = this.mat(0x59616c, { metalness: 0.75, roughness: 0.35, emissive: 0x14181d }), dark = this.mat(0x22262c, { metalness: 0.5 });
    const D = 0.8, W = 2.4, H = 2.15;
    this.box(0.06, H, W, dark, wall + 0.03, y);
    for (const s of [-1, 1]) this.box(D, H, 0.1, steel, wall + D / 2, y + s * (W / 2 - 0.05));
    for (const h of [0, 0.52, 1.04, 1.56, H - 0.08]) this.box(D, 0.06, W - 0.1, steel, wall + D / 2, y, h);
    this.world.solids.push(solidFromRect([wall, y - W / 2, wall + D + 0.1, y + W / 2], this.floorY, this.floorY + H, 'furniture'));
    TREASURES.forEach((ore, i) => {
      const cy = y + (i % 2 ? 0.55 : -0.55), h = 0.06 + Math.floor(i / 2) * 0.52;
      const list: THREE.Matrix4[] = [];
      for (let k = 0; k < 40; k++) list.push(new THREE.Matrix4().makeRotationY(Math.PI / 2 + rnd(-0.2, 0.2))
        .setPosition(wall + 0.62 - Math.floor(k / 5) % 4 * 0.14, this.floorY + h + 0.09 + Math.floor(k / 20) * 0.1, cy - 0.4 + (k % 5) * 0.2));
      const m = this.instances(oreShape(ore), this.gemMat(ore), list);
      m.count = 0;
      this.safeItems.set(ore, m);
    });
    // door, hinged on the left, with a spoked wheel
    this.safeDoor.position.set(wall + D + 0.05, this.floorY, y - W / 2);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.1, H, W), steel); leaf.position.set(0, H / 2, W / 2); this.safeDoor.add(leaf);
    const wheel = new THREE.Group(); wheel.position.set(0.11, 1.1, W / 2); this.safeDoor.add(wheel);
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.03, 8, 32).rotateY(Math.PI / 2), this.gold));
    for (let i = 0; i < 3; i++) { const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.52, 0.04), this.gold); spoke.rotation.x = (i * Math.PI) / 3; wheel.add(spoke); }
    this.group.add(this.safeDoor);
    const canvas = this.mat(0x4d6b3c, { emissive: 0x16220f }), strap = this.mat(0x2b2620);
    const part = (w: number, h: number, d: number, m: THREE.Material, x: number, py: number, z: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, py, z); this.backpack.add(o); };
    part(0.24, 0.36, 0.34, canvas, 0, 0.18, 0); part(0.08, 0.18, 0.28, canvas, 0.15, 0.12, 0);
    for (const s of [-0.09, 0.09]) part(0.012, 0.34, 0.035, strap, 0.126, 0.2, s);
    this.backpack.position.set(wall + 0.5, this.floorY + 1.62, y + 0.55); this.backpack.visible = false;
    this.group.add(this.backpack);
    this.safeSign.width = 512; this.safeSign.height = 128;
    this.safeSignTex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, W / 4), new THREE.MeshBasicMaterial({ map: this.safeSignTex }));
    plate.rotation.y = Math.PI / 2; plate.position.set(wall + D + 0.02, this.floorY + H + 0.34, y); this.group.add(plate);
  }

  update(dt: number) {
    const goal = this.safeOpen ? -1.9 : 0, r = this.safeDoor.rotation;
    r.y += (goal - r.y) * Math.min(1, dt * 4);
  }

  /** what is on the plinths (all gold and diamonds you own) and in the safe */
  showHaul(gold: number, diamonds: number, safe: Record<Ore, number>) {
    for (const t of this.treasure) t.mesh.count = Math.min(t.mesh.instanceMatrix.count, t.ore === 'gold' ? gold : diamonds);
    for (const [ore, m] of this.safeItems) m.count = Math.min(40, safe[ore]);
    const g = this.safeSign.getContext('2d')!;
    g.fillStyle = '#14181d'; g.fillRect(0, 0, 512, 128);
    g.strokeStyle = '#d9ad3c'; g.lineWidth = 6; g.strokeRect(3, 3, 506, 122);
    g.fillStyle = '#f4d98c'; g.textAlign = 'center'; g.font = '700 30px Georgia, serif'; g.fillText('THE SAFE', 256, 38);
    g.font = '20px system-ui, sans-serif';
    const items = TREASURES.map((o) => `${ORE_LABEL(o)} ${safe[o]}`);
    g.fillText(items.slice(0, 4).join('   '), 256, 74, 490); g.fillText(items.slice(4).join('   '), 256, 104, 490);
    this.safeSignTex.needsUpdate = true;
  }

  // ---------- the mine: blocks you can break
  private mine() {
    const [x0, y0, x1, y1] = ROCKS, LAYERS = 3, h = HEIGHT / LAYERS;
    const cells: Record<Ore, [number, number, number][]> = { stone: [], iron: [], gold: [], diamond: [], ruby: [], emerald: [], platinum: [], silver: [], quartz: [] };
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) for (let k = 0; k < LAYERS; k++) {
      const deep = (x - x0) / (x1 - x0), r = Math.random();          // the good stuff is further in
      // chance of each ore at the near end of the mine, plus how much more at the far end
      const odds: [Ore, number][] = [['diamond', 0.02 + deep * 0.05], ['ruby', 0.02 + deep * 0.03], ['emerald', 0.02 + deep * 0.03], ['platinum', 0.02 + deep * 0.03],
        ['gold', 0.07 + deep * 0.06], ['silver', 0.08], ['quartz', 0.09], ['iron', 0.2]];
      let sum = 0;
      const ore = odds.find(([, p]) => r < (sum += p))?.[0] ?? 'stone';
      cells[ore].push([x, y, k]);
    }
    const hits: Record<Ore, number> = { stone: 6, iron: 6, gold: 8, diamond: 10, ruby: 9, emerald: 9, platinum: 9, silver: 7, quartz: 6 };
    const geo = new THREE.BoxGeometry(1, h, 1);
    for (const ore of Object.keys(cells) as Ore[]) {
      const hp = hits[ore];
      const tex = speckled('#565049', ore === 'stone' ? null : `#${ORE_COLOR[ore].toString(16).padStart(6, '0')}`);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: ore === 'stone' ? 0.04 : 0.16 }), cells[ore].length);
      const list = cells[ore].map(([x, y, k], index) => {
        mesh.setMatrixAt(index, new THREE.Matrix4().setPosition(x + 0.5, this.floorY + (k + 0.5) * h, y + 0.5));
        mesh.setColorAt(index, new THREE.Color(1, 1, 1));
        const solid = solidFromRect([x, y, x + 1, y + 1], this.floorY + k * h, this.floorY + (k + 1) * h, 'rock');
        this.world.solids.push(solid);
        return { ore, hp, max: hp, solid, mesh, index };
      });
      mesh.frustumCulled = false;
      this.rocks.set(mesh, list);
      this.group.add(mesh);
    }
    for (const y of [2, 7, 12]) this.lamps.push(new THREE.Vector3(21.5, this.floorY + 2.6, y));
    for (const x of [24, 30]) this.lamps.push(new THREE.Vector3(x, this.floorY + 2.9, 7));
    for (const y of [2, 12]) this.box(0.2, 0.3, 0.2, this.mat(0xffc870, { emissive: 0xff9a30, emissiveIntensity: 1.8 }), 20.2, y, 2.3);
  }

  /** the rock the ray hits first, within reach */
  rockAt(ray: THREE.Raycaster): Rock | null {
    const hit = ray.intersectObjects([...this.rocks.keys()], false)[0];
    return hit && hit.instanceId !== undefined ? this.rocks.get(hit.object as THREE.InstancedMesh)![hit.instanceId] : null;
  }

  /** true when the block falls */
  strike(rock: Rock, damage: number) {
    rock.hp -= damage;
    if (rock.hp > 0) {
      const k = 0.35 + 0.65 * (rock.hp / rock.max);                 // cracked blocks darken
      rock.mesh.setColorAt(rock.index, new THREE.Color(k, k, k));
      rock.mesh.instanceColor!.needsUpdate = true;
      return false;
    }
    rock.solid.off = true;
    rock.mesh.setMatrixAt(rock.index, new THREE.Matrix4().makeScale(0, 0, 0));
    rock.mesh.instanceMatrix.needsUpdate = true;
    return true;
  }

  // ---------- lifts and the map
  private liftPad(l: Lift) {
    const [x, y] = l.at;
    this.group.add(liftPad(x, this.floorY, y));
    this.sign(l.name, x, y, 2.75, 1.7);
    if (x > HALL[0] && x < HALL[2] && y > HALL[1] && y < HALL[3]) return;
    // a lamp and, against the nearest wall of the little lobby, a TV
    this.lamps.push(new THREE.Vector3(x, this.floorY + 2.7, y));
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      let d = 0.5;
      while (d < 8 && this.isOpen(x + dx * d, y + dy * d)) d += 0.25;
      const wx = Math.floor(x + dx * d) + (dx < 0 ? 1 : 0), wy = Math.floor(y + dy * d) + (dy < 0 ? 1 : 0);
      const px = dx ? wx : x, py = dy ? wy : y, ry = Math.atan2(-dx, -dy);
      if (d >= 8 || !this.isOpen(px - dx * 0.3 + dy * 0.7, py - dy * 0.3 + dx * 0.7) || !this.isOpen(px - dx * 0.3 - dy * 0.7, py - dy * 0.3 - dx * 0.7)) continue;
      this.tv(px - dx * 0.03, py - dy * 0.03, 1.55, ry, 1.3);
      this.tvs.push([px - dx * 0.4, py - dy * 0.4]);
      break;
    }
  }

  /** a framed screen; `ry` = the way it faces */
  tv(x: number, y: number, h: number, ry: number, w: number) {
    const g = new THREE.Group(); g.position.set(x, this.floorY + h, y); g.rotation.y = ry;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, (w * 9) / 16 + 0.1, 0.06), this.mat(0x101014));
    const s = screenPlane(w, (w * 9) / 16); s.position.z = 0.04;
    g.add(frame, s); this.group.add(g);
  }

  nameAt(x: number, y: number) {
    const inside = ([x0, y0, x1, y1]: Rect) => x >= x0 && x < x1 && y >= y0 && y < y1;
    return inside(HALL) ? 'Great hall' : inside(TREASURE) ? 'Treasure room' : inside(MINE) ? 'The mine' : 'Tunnels';
  }

  private drawPlan() {
    this.map.width = NX; this.map.height = NY;
    const g = this.map.getContext('2d')!;
    let x0 = NX, y0 = NY, x1 = 0, y1 = 0;
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) if (this.open[j * NX + i]) {
      const x = X0 + i + 0.5, y = Y0 + j + 0.5, n = this.nameAt(x, y);
      g.fillStyle = n === 'The mine' ? '#8d8478' : n === 'Treasure room' ? '#e5bd48' : n === 'Great hall' ? '#f0e8d6' : '#c9bfa9';
      g.fillRect(i, j, 1, 1);
      x0 = Math.min(x0, i); y0 = Math.min(y0, j); x1 = Math.max(x1, i + 1); y1 = Math.max(y1, j + 1);
    }
    this.bounds = [X0 + x0 - 4, Y0 + y0 - 4, X0 + x1 + 4, Y0 + y1 + 4];
  }

  /**
   * The pull-out map: every tunnel and entrance on top, the middle (hall, treasury, mine) enlarged below.
   * `here` = your plan position; `locked` tells which neighbour entrances are still shut.
   */
  fullMap(canvas: HTMLCanvasElement, here: { x: number; y: number; angle: number }, locked: (name: string) => boolean) {
    const g = canvas.getContext('2d')!;
    const W = canvas.width, TOP = 380;
    g.fillStyle = '#241a12'; g.fillRect(0, 0, W, canvas.height);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const view = (box: Rect, top: number, height: number, central: boolean) => {
      const s = Math.min(W / (box[2] - box[0]), height / (box[3] - box[1]));
      const T = (x: number, y: number): [number, number] => [(W - (box[2] - box[0]) * s) / 2 + (x - box[0]) * s, top + (height - (box[3] - box[1]) * s) / 2 + (y - box[1]) * s];
      g.save(); g.beginPath(); g.rect(0, top, W, height); g.clip();
      g.imageSmoothingEnabled = false;
      const [ox, oy] = T(X0, Y0);
      g.drawImage(this.map, ox, oy, NX * s, NY * s);
      const label = (text: string, x: number, y: number, size = 12, color = '#fff') => {
        const [px, py] = T(x, y);
        g.font = `700 ${size}px system-ui, sans-serif`; g.lineWidth = 3; g.strokeStyle = '#1a120c';
        g.strokeText(text, px, py); g.fillStyle = color; g.fillText(text, px, py);
      };
      for (const l of this.lifts) {
        const [px, py] = T(l.at[0], l.at[1]);
        const house = l.name.startsWith('Neighbour');
        g.fillStyle = !house ? '#2ad0ff' : locked(l.name) ? '#e4483a' : '#3fd86a';
        g.beginPath(); g.arc(px, py, central ? 7 : house ? 8 : 5, 0, 7); g.fill();
        if (house) label(l.name.split(' ')[1], l.at[0], l.at[1], 10);
      }
      if (central) {
        label('TREASURY', -13, 3.5, 13, '#ffe38a'); label('safe', -16.6, 6, 11, '#ffe38a');
        label('GREAT HALL', 4, 13, 13); label('THE MINE', 27, 7, 13);
        for (const l of this.lifts) if (!l.name.startsWith('Neighbour')) label(l.name === 'Tower' ? 'Tower entrance' : 'House (garage)', l.at[0] + (l.name === 'Tower' ? 4 : -1), l.at[1] - 2, 11, '#9fe8ff');
      }
      const [px, py] = T(here.x, here.y);
      g.translate(px, py); g.rotate(here.angle);
      g.fillStyle = '#ff7a2f'; g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(10, 0); g.lineTo(-7, 7); g.lineTo(-3, 0); g.lineTo(-7, -7); g.closePath(); g.stroke(); g.fill();
      g.restore();
      return T;
    };
    const central: Rect = [-20, -8, 36, 24];
    const T = view(this.bounds, 0, TOP, false);
    const [ax, ay] = T(central[0], central[1]), [bx, by] = T(central[2], central[3]);
    g.strokeStyle = '#ffd75a'; g.lineWidth = 2; g.strokeRect(ax, ay, bx - ax, by - ay);
    view(central, TOP + 6, canvas.height - TOP - 6, true);
    g.strokeStyle = '#ffd75a'; g.strokeRect(1, TOP + 6, W - 2, canvas.height - TOP - 7);
  }

  /** top-down map centred on you, on the minimap canvas */
  drawMap(canvas: HTMLCanvasElement, px: number, py: number, angle: number) {
    const g = canvas.getContext('2d')!;
    const W = canvas.width / (devicePixelRatio || 1), H = canvas.height / (devicePixelRatio || 1), s = 3.2;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#241a12'; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = false;
    g.drawImage(this.map, W / 2 - (px - X0) * s, H / 2 - (py - Y0) * s, NX * s, NY * s);
    for (const l of this.lifts) {
      const x = W / 2 + (l.at[0] - px) * s, y = H / 2 + (l.at[1] - py) * s;
      g.fillStyle = '#2aa6c8'; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
    }
    g.save(); g.translate(W / 2, H / 2); g.rotate(angle);
    g.fillStyle = '#e4572e'; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(10, 0); g.lineTo(-7, 7); g.lineTo(-3, 0); g.lineTo(-7, -7); g.closePath(); g.stroke(); g.fill();
    g.restore();
  }
}

export function liftPad(x: number, y: number, z: number) {
  const g = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, 32), new THREE.MeshStandardMaterial({ color: 0x20333a, metalness: 0.7, roughness: 0.3 }));
  disc.position.y = 0.03;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.035, 8, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x59e0ff, emissive: 0x2bbfe8, emissiveIntensity: 1.4 }));
  ring.position.y = 0.07;
  g.add(disc, ring); g.position.set(x, y, z);
  return g;
}
