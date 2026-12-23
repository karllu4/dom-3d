import * as THREE from 'three';
import type { World } from './physics';

/**
 * Monsters of the mirror world (the same place under a violet sky). Your light is the only weapon there.
 * Wisp: a floating eye in a ring of shards. Stalker: a low, fast, eight-legged thing that zigzags.
 * Warden (boss): a tall antlered shade; like the zombie boss it drops a key.
 */
export type MirrorKind = 'wisp' | 'stalker' | 'warden';

const STATS = {
  wisp: { hp: 3, speed: 1.9, height: 1.3, reach: 0.9 },
  stalker: { hp: 4, speed: 2.5, height: 0.5, reach: 1.0 },
  warden: { hp: 14, speed: 2.3, height: 1.7, reach: 1.3 },
};

export class MirrorMonster {
  readonly group = new THREE.Group();
  readonly isBoss: boolean;
  hp: number;
  dead = false;
  caught = false;
  private body = new THREE.Group();
  private limbs: THREE.Object3D[] = [];
  private t = Math.random() * 10;
  private heading = Math.random() * 6.28;
  private retreat = 0;
  private dieT = 0;
  private detour = 0;
  private side = 1;
  private floor: number;

  constructor(readonly kind: MirrorKind, private groundZ: number, private world: World, x: number, z: number) {
    this.hp = STATS[kind].hp; this.isBoss = kind === 'warden'; this.floor = groundZ;
    this.group.position.set(x, groundZ, z); this.group.add(this.body); this.group.name = `mirror-${kind}`;
    const M = (c: number, e = 0, i = 1) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, emissive: e, emissiveIntensity: i });
    const add = (p: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, px: number, py: number, pz: number) => { const o = new THREE.Mesh(geo, m); o.position.set(px, py, pz); p.add(o); return o; };
    const box = (p: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, px: number, py: number, pz: number) => add(p, new THREE.BoxGeometry(w, h, d), m, px, py, pz);
    if (kind === 'wisp') {
      add(this.body, new THREE.IcosahedronGeometry(0.26, 1), M(0x1b5c66, 0x22d5e8, 0.9), 0, 0, 0);
      add(this.body, new THREE.SphereGeometry(0.11, 14, 10), M(0xffffff, 0xffffff, 0.8), 0, 0, 0.22);
      add(this.body, new THREE.SphereGeometry(0.05, 10, 8), M(0x10051a), 0, 0, 0.32);
      for (let i = 0; i < 6; i++) {
        const s = add(this.body, new THREE.TetrahedronGeometry(0.11), M(0x7a2ea0, 0xd65bff, 0.8), 0, 0, 0);
        this.limbs.push(s);
      }
    } else if (kind === 'stalker') {
      const shell = M(0x2a1030, 0x3a0a4a), red = M(0xff3030, 0xff2020, 1.8);
      add(this.body, new THREE.SphereGeometry(0.32, 12, 8), shell, 0, 0.42, -0.2).scale.set(1, 0.7, 1.25);
      box(this.body, 0.3, 0.2, 0.3, shell, 0, 0.4, 0.25);
      for (const [ex, ey] of [[-0.09, 0.45], [0.09, 0.45], [-0.035, 0.49], [0.035, 0.49]]) box(this.body, 0.045, 0.045, 0.02, red, ex, ey, 0.41);
      for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
        const leg = new THREE.Group(); leg.position.set(sx * 0.14, 0.42, 0.22 - i * 0.14); leg.rotation.y = sx * (i - 1.5) * -0.3; this.body.add(leg);
        box(leg, 0.42, 0.055, 0.055, shell, sx * 0.19, 0.08, 0).rotation.z = sx * 0.4;
        box(leg, 0.055, 0.56, 0.055, shell, sx * 0.42, -0.11, 0).rotation.z = sx * 0.18;
        this.limbs.push(leg);
      }
    } else {
      const cloak = M(0x171028, 0x1c0b3a), bone = M(0xd8d0e8, 0x403060), eye = M(0x6bffb0, 0x3bff90, 2);
      add(this.body, new THREE.ConeGeometry(0.65, 2.0, 9, 1, true), cloak, 0, 1.25, 0).material.side = THREE.DoubleSide;
      box(this.body, 0.66, 0.4, 0.34, cloak, 0, 2.0, 0);
      box(this.body, 0.34, 0.4, 0.3, bone, 0, 2.42, 0.04);
      for (const sx of [-1, 1]) {
        box(this.body, 0.08, 0.05, 0.02, eye, sx * 0.085, 2.45, 0.2);
        box(this.body, 0.06, 0.55, 0.06, bone, sx * 0.24, 2.84, 0).rotation.z = -sx * 0.55;
        box(this.body, 0.05, 0.3, 0.05, bone, sx * 0.46, 2.98, 0).rotation.z = sx * 0.25;
        const arm = new THREE.Group(); arm.position.set(sx * 0.42, 2.1, 0); this.body.add(arm);
        box(arm, 0.1, 1.1, 0.1, cloak, 0, -0.55, 0); box(arm, 0.14, 0.24, 0.1, bone, 0, -1.2, 0);
        this.limbs.push(arm);
      }
    }
  }

  get risen() { return this.hp > 0; }

  hit(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, cone: number) {
    if (this.hp <= 0) return false;
    const p = this.group.position;
    const c = new THREE.Vector3(p.x, p.y + STATS[this.kind].height, p.z).sub(origin);
    const dist = c.length();
    if (dist > maxDist || dist < 0.01) return false;
    if (c.normalize().angleTo(dir) > cone + 0.5 / dist) return false;
    return this.world.lineClear(origin.x, origin.z, p.x, p.z, p.y, 1.6);
  }

  hurt() {
    if (this.hp <= 0) return 0;
    this.hp--;
    this.retreat = this.isBoss ? 0.5 : 1.4; this.caught = false;
    return this.hp;
  }

  repel(_from: THREE.Vector3) { this.retreat = 2.5; this.caught = false; }

  update(dt: number, player: THREE.Vector3) {
    dt = Math.min(dt, 0.1);
    this.t += dt;
    const g = this.group, p = g.position, st = STATS[this.kind];
    if (this.hp <= 0) {                                   // spins apart and is gone
      this.dieT += dt; this.caught = false;
      this.body.rotation.y += dt * 14; this.body.scale.setScalar(Math.max(0.01, 1 - this.dieT / 1.2)); this.body.position.y += dt * 1.2;
      if (this.dieT > 1.2) this.dead = true;
      return;
    }
    const dx = player.x - p.x, dz = player.z - p.z, d = Math.hypot(dx, dz);
    const sameLevel = Math.abs(player.y - 1.7 - p.y) < 1.8;
    let want = d < 30 ? Math.atan2(dx, dz) : this.heading + Math.sin(this.t * 0.4) * 0.02;
    let speed = d < 30 ? st.speed : 0.8;
    if (this.retreat > 0) { this.retreat -= dt; want = Math.atan2(-dx, -dz); speed = 3.2; }
    else if (this.kind === 'stalker' && d > 2.5) want += Math.sin(this.t * 2.6) * 0.9;
    if (this.detour > 0) { this.detour -= dt; want += this.side * 1.5; }       // walking round a wall
    const turn = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
    this.heading += turn * Math.min(1, dt * 5);
    const step = speed * dt;
    const pos = { x: p.x + Math.sin(this.heading) * step, y: p.z + Math.cos(this.heading) * step };
    this.world.resolve(pos, 0.3, this.floor, 1.7);
    if (this.detour <= 0 && Math.hypot(pos.x - p.x, pos.y - p.z) < step * 0.4) { this.detour = 1.2; this.side = Math.random() < 0.5 ? -1 : 1; }
    p.x = pos.x; p.z = pos.y;
    const gnd = this.world.groundAt(p.x, p.z, this.floor + 0.1);
    this.floor = Number.isFinite(gnd) ? Math.max(gnd, this.groundZ) : this.groundZ;
    p.y = this.floor;
    g.rotation.y = this.heading;
    this.caught = this.retreat <= 0 && d < st.reach && sameLevel && this.world.lineClear(p.x, p.z, player.x, player.z, p.y, 1.6);
    if (this.kind === 'wisp') {
      this.body.position.y = st.height + Math.sin(this.t * 2.2) * 0.18;
      this.limbs.forEach((s, i) => { const a = this.t * 2.4 + (i * Math.PI) / 3; s.position.set(Math.cos(a) * 0.48, Math.sin(a) * 0.48, -0.05); s.rotation.set(a, a, 0); });
    } else if (this.kind === 'stalker') {
      this.limbs.forEach((l, i) => { l.rotation.z = Math.sin(this.t * 16 + (i % 2 ? Math.PI : 0) + (i > 3 ? 1.5 : 0)) * 0.22; });
    } else {
      this.body.position.y = 0.12 + Math.sin(this.t * 1.5) * 0.1;
      this.limbs.forEach((a, i) => { a.rotation.x = -0.9 + Math.sin(this.t * 2 + i * 2) * 0.35; });
    }
  }
}

/** Keeps the mirror world populated around the player while they are in it. */
export class MirrorWorld {
  readonly group = new THREE.Group();
  monsters: MirrorMonster[] = [];
  private spawnT = 0;
  private bossT = 25;                  // first chance of a Warden comes a little after you arrive

  constructor(private groundZ: number, private world: World, private isIndoors: (x: number, y: number) => boolean, private onMessage: (m: string) => void) {
    this.group.visible = false;
  }

  spawn(kind: MirrorKind, player: THREE.Vector3) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const a = Math.random() * Math.PI * 2, r = 11 + Math.random() * 9;
      const x = player.x + Math.cos(a) * r, z = player.z + Math.sin(a) * r;
      if (this.isIndoors(x, z)) continue;
      const m = new MirrorMonster(kind, this.groundZ, this.world, x, z);
      this.monsters.push(m); this.group.add(m.group);
      return m;
    }
    return null;
  }

  /** called when you step through: nothing may be waiting right on top of you */
  enter(player: THREE.Vector3) {
    for (const m of this.monsters.filter((m) => Math.hypot(m.group.position.x - player.x, m.group.position.z - player.z) < 8)) this.remove(m);
    this.spawnT = 3;
  }

  private remove(m: MirrorMonster) { this.group.remove(m.group); this.monsters.splice(this.monsters.indexOf(m), 1); }

  update(dt: number, player: THREE.Vector3) {
    this.spawnT += dt; this.bossT -= dt;
    if (this.spawnT >= 8) {
      this.spawnT = 0;
      if (this.monsters.filter((m) => !m.isBoss).length < 6) this.spawn(Math.random() < 0.55 ? 'wisp' : 'stalker', player);
    }
    if (this.bossT <= 0) {
      this.bossT = 60;
      if (!this.monsters.some((m) => m.isBoss) && Math.random() < 0.5 && this.spawn('warden', player)) this.onMessage('A WARDEN stirs! It carries a key');
    }
    for (const m of [...this.monsters]) { m.update(dt, player); if (m.dead) this.remove(m); }
  }

  markers() {
    return this.monsters.map((m) => ({ x: m.group.position.x, y: m.group.position.z, color: m.isBoss ? '#3bff90' : m.kind === 'wisp' ? '#4bd6ff' : '#ff4040' }));
  }
}
