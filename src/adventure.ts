import * as THREE from 'three';

/** Things to find (boss keys, portal pieces) and the portal built from the pieces. */
export const PIECES_NEEDED = 4;
export type Dimension = 'real' | 'mirror';
export type LootKind = 'key' | 'piece';

interface Pickup { kind: LootKind; dim: Dimension; group: THREE.Group; item: THREE.Group; pos: THREE.Vector3 }

const glow = (color: number, intensity: number) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.35, metalness: 0.4 });

function keyModel() {
  const g = new THREE.Group(), gold = glow(0xf2b629, 0.8);
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 10, 24), gold); bow.position.y = 0.14; g.add(bow);
  const part = (w: number, h: number, x: number, y: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), gold); m.position.set(x, y, 0); g.add(m); };
  part(0.045, 0.3, 0, -0.1); part(0.09, 0.045, 0.06, -0.23); part(0.07, 0.045, 0.05, -0.14);
  return g;
}

/** an arc of the portal's frame */
function pieceModel() {
  const g = new THREE.Group();
  const arc = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 8, 12, Math.PI / 2), glow(0x8a4bff, 1.2));
  arc.position.set(-0.2, -0.2, 0); g.add(arc);
  return g;
}

export class Loot {
  private items: Pickup[] = [];
  private t = 0;

  constructor(private scene: THREE.Scene, private onTake: (kind: LootKind) => void) {}

  /** `at` is the floor point under the item */
  drop(kind: LootKind, at: THREE.Vector3, dim: Dimension) {
    const group = new THREE.Group(), item = kind === 'key' ? keyModel() : pieceModel();
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 2.6, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: kind === 'key' ? 0xffd24a : 0xa66bff, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
    beacon.position.y = 1.3;
    item.position.y = 0.9;
    group.add(beacon, item); group.position.copy(at); this.scene.add(group);
    this.items.push({ kind, dim, group, item, pos: at.clone() });
  }

  markers(dim: Dimension) {
    return this.items.filter((i) => i.dim === dim).map((i) => ({ x: i.pos.x, y: i.pos.z, color: i.kind === 'key' ? '#ffd24a' : '#a66bff' }));
  }

  /** feet = height of the floor the player stands on; walking over an item picks it up */
  update(dt: number, dim: Dimension, px: number, py: number, feet: number, canTake: boolean) {
    this.t += dt;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.group.visible = it.dim === dim;
      it.item.rotation.y = this.t * 1.8; it.item.position.y = 0.9 + Math.sin(this.t * 2.5) * 0.08;
      if (!canTake || it.dim !== dim || Math.hypot(px - it.pos.x, py - it.pos.z) > 1.1 || Math.abs(feet - it.pos.y) > 1.6) continue;
      this.scene.remove(it.group); this.items.splice(i, 1);
      this.onTake(it.kind);
    }
  }
}

/** A standing oval gate. It exists at the same spot in both worlds; walking into it swaps them. */
export class Portal {
  readonly group = new THREE.Group();
  placed = false;
  private disc: THREE.Mesh;
  private armed = false;

  constructor(scene: THREE.Scene, [rim, swirl]: [number, number] = [0x8a4bff, 0xd65bff]) {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d')!;
    x.fillStyle = '#12041f'; x.fillRect(0, 0, 256, 256);
    for (let arm = 0; arm < 5; arm++) {
      x.strokeStyle = `#${(arm % 2 ? swirl : rim).toString(16).padStart(6, '0')}`; x.lineWidth = 9; x.beginPath();
      for (let k = 0; k <= 60; k++) { const a = arm * 1.2566 + k * 0.11, r = k * 2.1; x.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); }
      x.stroke();
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.center.set(0.5, 0.5);
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 40), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: true, opacity: 0.92, fog: false }));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.57, 0.07, 10, 48), glow(rim, 1.1));
    const oval = new THREE.Group(); oval.add(this.disc, ring); oval.scale.set(1, 1.7, 1); oval.position.y = 1.05;
    this.group.add(oval); this.group.visible = false; this.group.name = 'portal';
    scene.add(this.group);
  }

  place(x: number, z: number, floor: number, facing: number) {
    this.group.position.set(x, floor, z); this.group.rotation.y = facing;
    this.group.visible = this.placed = true; this.armed = false;
  }

  /** true on the frame the player steps into it (after having been away from it) */
  update(dt: number, px: number, py: number, feet: number): boolean {
    if (!this.placed) return false;
    const m = (this.disc.material as THREE.MeshBasicMaterial).map!;
    m.rotation -= dt * 1.6;
    const d = Math.hypot(px - this.group.position.x, py - this.group.position.z);
    const level = Math.abs(feet - this.group.position.y) < 0.9;
    if (d > 1.1 || !level) { this.armed = true; return false; }
    if (!this.armed || d > 0.55) return false;
    this.armed = false;
    return true;
  }
}
