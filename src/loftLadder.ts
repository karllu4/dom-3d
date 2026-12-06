import * as THREE from 'three';
import type { Materials } from './materials';
import { solidFromRect, type World, type Solid } from './physics';
import type { LoftHatchJ, Pt, Rect } from './types';

/** What climbing needs to move (the Player). `eye` overrides the eye height while on the ladder. */
export interface Climber { pos: { x: number; y: number }; feet: number; crouch: boolean; eye: number | null }

const CLIMB_SPEED = 0.9;                  // m/s along the ladder
const EYE_STAND = 1.72, EYE_LOFT = 1.0;   // as in player.ts: standing, crouched

/**
 * Folding loft ladder in a ceiling box. Closed: lid flush with the ceiling, the three ladder sections stacked in the box.
 * Opening (E): first the lid swings down about the hinge to the ladder angle, then the sections slide out to the floor.
 * Local frame: u runs from the hinge towards the free end (local -Z), height 0 = ceiling face.
 */
export class LoftLadder {
  open = false;
  readonly noun = 'loft ladder';
  center: Pt;
  floorZ: number;
  label: string;
  private t = 0;
  private lid = new THREE.Group();
  private sections: THREE.Group[] = [];
  private angle: number;
  private seg: number;
  private solid: Solid;
  private s: number | null = null;          // distance climbed along `path`; null = not on the ladder
  private path: [number, number, number][] = [];   // plan x, y, feet height
  private uphill: Pt;
  private deck: LoftHatchJ['deck'];

  constructor(parent: THREE.Group, c: LoftHatchJ, mats: Materials, world: World) {
    const [x0, y0, x1, y1] = c.rect;
    const alongY = c.hinge === 'y0' || c.hinge === 'y1';
    const L = alongY ? y1 - y0 : x1 - x0, W = alongY ? x1 - x0 : y1 - y0;
    // unit vector from the hinge towards the free end, in plan coordinates, and the hinge's midpoint
    const dir: Pt = c.hinge === 'y1' ? [0, -1] : c.hinge === 'y0' ? [0, 1] : c.hinge === 'x1' ? [-1, 0] : [1, 0];
    const hinge: Pt = alongY ? [(x0 + x1) / 2, c.hinge === 'y1' ? y1 : y0] : [c.hinge === 'x1' ? x1 : x0, (y0 + y1) / 2];
    const H = c.ceilZ - c.floorZ;
    this.angle = Math.atan2(H, c.run);
    this.seg = (H + 0.04) / Math.sin(this.angle) / 3;
    this.floorZ = c.floorZ;
    this.label = c.label ?? 'loft ladder';

    const white = new THREE.MeshStandardMaterial({ color: 0xf2f1ec, roughness: 0.7 });
    const root = new THREE.Group();
    root.name = 'loft-ladder';
    root.position.set(hinge[0], c.ceilZ, hinge[1]);
    root.rotation.y = Math.atan2(-dir[0], -dir[1]);   // local -Z -> dir
    parent.add(root);
    const box = (w: number, h: number, l: number, x: number, y: number, u: number, m: THREE.Material, to: THREE.Group) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m);
      mesh.position.set(x, y, -u);
      mesh.castShadow = mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    // box in the ceiling opening and the trim round it
    for (const s of [-1, 1]) {
      box(0.02, c.boxHeight, L, s * (W / 2 - 0.01), c.boxHeight / 2, L / 2, mats.timber, root);
      box(W, c.boxHeight, 0.02, 0, c.boxHeight / 2, s < 0 ? 0.01 : L - 0.01, mats.timber, root);
      box(0.06, 0.012, L + 0.12, s * (W / 2 + 0.02), -0.006, L / 2, white, root);
      box(W - 0.02, 0.012, 0.06, 0, -0.006, s < 0 ? -0.02 : L + 0.02, white, root);
    }
    root.add(this.lid);
    box(W - 0.05, 0.087, L - 0.05, 0, 0.044, L / 2, white, this.lid);   // 87 mm insulated lid
    const LW = 0.37, rise = 0.25;
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      g.position.y = 0.045 - i * 0.012 + 0.07;
      for (const s of [-1, 1]) box(0.026, 0.08, this.seg, s * (LW / 2 - 0.013), 0, this.seg / 2, mats.timber, g);
      for (let u = rise * Math.sin(this.angle); u < this.seg; u += rise / Math.sin(this.angle)) {
        box(LW - 0.05, 0.026, 0.08, 0, 0, u, mats.timber, g).rotation.x = this.angle;   // level when the ladder is down
      }
      this.sections.push(g);
      this.lid.add(g);
    }

    // you walk around the lowered ladder: block the part of it that is below head height
    const u0 = c.run * Math.max(0, 1 - 1.9 / H), u1 = c.run;
    const at = (u: number, side: number): Pt => [hinge[0] + dir[0] * u - dir[1] * side, hinge[1] + dir[1] * u + dir[0] * side];
    const [ax, ay] = at(u0, -LW / 2), [bx, by] = at(u1, LW / 2);
    const r: Rect = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
    this.solid = solidFromRect(r, c.floorZ, c.floorZ + 1.9, 'loft-ladder');
    world.solids.push(this.solid);
    this.center = at((u0 + u1) / 2, 0);
    this.uphill = [-dir[0], -dir[1]];
    this.deck = c.deck;
    if (c.deck) {
      // climb: up the ladder to just short of the hinge, then straight up through the opening onto the deck
      const zAt = (u: number) => c.floorZ + H * (1 - u / c.run), uTop = 0.35;
      this.path = [[...at(c.run, 0), c.floorZ], [...at(uTop, 0), zAt(uTop)], [...at(uTop, 0), c.deck.z]];
      // deck boards round the opening you come up through (the opening itself carries you too, so you cannot fall in)
      const [dx0, dy0, dx1, dy1] = c.deck.rect, [hx0, hy0, hx1, hy1] = c.deck.hole;
      const pieces: Rect[] = [[dx0, dy0, hx0, dy1], [hx1, dy0, dx1, dy1], [hx0, dy0, hx1, hy0], [hx0, hy1, hx1, dy1]];
      for (const [px0, py0, px1, py1] of pieces) {
        if (px1 - px0 < 0.01 || py1 - py0 < 0.01) continue;
        const m = new THREE.Mesh(new THREE.BoxGeometry(px1 - px0, 0.022, py1 - py0), mats.timber);
        m.position.set((px0 + px1) / 2, c.deck.z - 0.011, (py0 + py1) / 2);
        m.receiveShadow = true;
        parent.add(m);
      }
      world.solids.push(solidFromRect(c.deck.rect, c.deck.z - 0.022, c.deck.z, 'floor'));
      world.loft = { z: c.deck.z - 0.1, roofH: world.roofH };   // no ceiling lining up there
    }
    this.apply();
  }

  toggle() { if (this.s === null) this.open = !this.open; }   // not while someone is on it

  private get length() {
    let n = 0;
    for (let i = 1; i < this.path.length; i++) n += Math.hypot(...this.path[i].map((v, k) => v - this.path[i - 1][k]));
    return n;
  }

  private atFoot(p: Climber) {
    const [x, y, z] = this.path[0];
    return Math.abs(p.feet - z) < 0.3 && Math.hypot(p.pos.x - x, p.pos.y - y) < 0.8;
  }

  private atTop(p: Climber) {
    const [x0, y0, x1, y1] = this.deck!.hole;
    return Math.abs(p.feet - this.deck!.z) < 0.1 && p.pos.x > x0 && p.pos.x < x1 && p.pos.y > y0 && p.pos.y < y1;
  }

  hint(p: Climber): string | null {
    if (!this.deck || this.t < 1) return null;
    if (this.s !== null) return 'W — up · S — down';
    if (this.atTop(p)) return 'S — climb down';
    if (this.atFoot(p)) return 'W (facing the ladder) — climb up · E — close loft ladder';
    return null;
  }

  abort(p: Climber) { this.s = null; p.eye = null; }

  /** Called each frame with the forward input (-1..1) and the view direction; true while the ladder is moving the player. */
  climb(p: Climber, forward: number, look: Pt, dt: number): boolean {
    if (!this.deck) return false;
    const len = this.length;
    if (this.s === null) {
      if (this.t < 1) return false;
      if (forward > 0 && this.atFoot(p) && look[0] * this.uphill[0] + look[1] * this.uphill[1] > 0.5) this.s = 0;
      else if (forward < 0 && this.atTop(p)) this.s = len;
      else return false;
    }
    this.s = Math.max(0, Math.min(len, this.s + forward * CLIMB_SPEED * dt));
    let rest = this.s, i = 1, seg = 0;
    for (; i < this.path.length; i++) {
      seg = Math.hypot(...this.path[i].map((v, k) => v - this.path[i - 1][k]));
      if (rest <= seg || i === this.path.length - 1) break;
      rest -= seg;
    }
    const a = this.path[i - 1], b = this.path[i], f = seg ? Math.min(1, rest / seg) : 1;
    p.pos = { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f };
    p.feet = a[2] + (b[2] - a[2]) * f;
    p.eye = i === 2 ? EYE_STAND + (EYE_LOFT - EYE_STAND) * f : EYE_STAND;   // duck as you come up under the roof
    if (this.s === len && forward > 0) { p.crouch = true; this.abort(p); }
    else if (this.s === 0 && forward < 0) { p.crouch = false; this.abort(p); }
    return true;
  }

  update(dt: number) {
    const target = this.open ? 1 : 0;
    if (this.t === target) return;
    this.t += Math.sign(target - this.t) * Math.min(Math.abs(target - this.t), dt * 0.45);
    this.apply();
  }

  private apply() {
    const swing = Math.min(1, this.t * 2), slide = Math.max(0, this.t * 2 - 1);
    this.lid.rotation.x = -this.angle * swing;
    this.sections.forEach((g, i) => { g.position.z = -i * this.seg * slide; g.visible = this.t > 0; });
    this.solid.off = this.t < 0.9;
  }
}
