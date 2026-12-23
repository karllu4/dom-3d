import * as THREE from 'three';
import { World, solidFromRect } from './physics';
import { liftPad } from './underground';

/**
 * Stone lookout tower on the west side of the plot, in front of the house: a stair winds round the inside walls up to
 * the roof deck (where the drone docks); the lift in the middle of the ground floor goes underground.
 */
export const TOWER = { x: -3.3, y: 19.4, half: 2.3, top: 9.6 };

export function buildTower(parent: THREE.Object3D, world: World, gz: number) {
  const g = new THREE.Group(); g.name = 'tower'; parent.add(g);
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x2 = c.getContext('2d')!;
  x2.fillStyle = '#6f6a62'; x2.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) for (let i = -1; i < 4; i++) {
    const v = 140 + Math.random() * 45;
    x2.fillStyle = `rgb(${v},${v - 6},${v - 16})`; x2.fillRect(i * 80 + (r % 2) * 40 + 2, r * 32 + 2, 76, 28);
  }
  const stone = (w: number, h: number) => {
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(w / 2, h / 2);
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
  };
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a38, roughness: 0.8 });
  const slate = new THREE.MeshStandardMaterial({ color: 0x3a3d43, roughness: 0.8 });
  const { x: cx, y: cy, half: H, top } = TOWER;
  const T = 0.3, inner = H - T;                              // 4 × 4 m inside
  /** box over the plan rectangle (relative to the tower centre) between heights a..b above the ground */
  const block = (x0: number, y0: number, x1: number, y1: number, a: number, b: number, m: THREE.Material, solid = true) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, b - a, y1 - y0), m);
    o.position.set(cx + (x0 + x1) / 2, gz + (a + b) / 2, cy + (y0 + y1) / 2);
    o.castShadow = o.receiveShadow = true; g.add(o);
    if (solid) world.solids.push(solidFromRect([cx + x0, cy + y0, cx + x1, cy + y1], gz + a, gz + b, 'tower'));
  };
  const wall = stone(4.6, top), D = 0.7;                     // door half-width, on the side facing the house (-y)
  block(-H, -H, -D, -inner, 0, top, wall); block(D, -H, H, -inner, 0, top, wall); block(-D, -H, D, -inner, 2.3, top, wall);
  block(-H, inner, H, H, 0, top, wall);
  block(-H, -inner, -inner, inner, 0, top, wall); block(inner, -inner, H, inner, 0, top, wall);
  block(-inner, -inner, inner, inner, 0, 0.04, slate, false);
  // arrow-slit windows that glow at night
  const slit = new THREE.MeshStandardMaterial({ color: 0x20252c, emissive: 0xc58a30, emissiveIntensity: 0.7 });
  for (const h of [3, 6, 8.2]) for (const s of [-1, 1]) { block(s * H - 0.03, -0.14, s * H + 0.03, 0.14, h, h + 0.9, slit, false); block(-0.14, s * H - 0.03, 0.14, s * H + 0.03, h, h + 0.9, slit, false); }

  // ---------- the stair: a 1 m wide flight along each wall in turn, 8 steps of 20 cm per side
  // corners of the ring, in climbing order, starting right of the door
  const corner: [number, number][] = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
  for (let k = 0; k < 6; k++) {
    const [ax, ay] = corner[k % 4], [bx, by] = corner[(k + 1) % 4];
    for (let i = 0; i < 8; i++) {
      const h = (k * 8 + i + 1) * 0.2;
      let r: [number, number, number, number];
      if (i < 7) {                                            // treads between the two corner squares
        const s0 = -1 + (i * 2) / 7, s1 = -1 + ((i + 1) * 2) / 7;
        if (ax === bx) { const ys = [s0 * (by > ay ? 1 : -1), s1 * (by > ay ? 1 : -1)].sort((p, q) => p - q); r = [ax > 0 ? 1 : -2, ys[0], ax > 0 ? 2 : -1, ys[1]]; }
        else { const xs = [s0 * (bx > ax ? 1 : -1), s1 * (bx > ax ? 1 : -1)].sort((p, q) => p - q); r = [xs[0], ay > 0 ? 1 : -2, xs[1], ay > 0 ? 2 : -1]; }
      } else r = [bx > 0 ? 1 : -2, by > 0 ? 1 : -2, bx > 0 ? 2 : -1, by > 0 ? 2 : -1];   // landing in the next corner
      block(...r, h - 0.22, h, wood);
    }
  }
  // roof deck, open above the last two flights (they climb the right-hand and far sides again)
  block(-inner, -inner, 1, 1, top - 0.2, top, slate);
  block(1, -inner, inner, -1, top - 0.2, top, slate);
  block(-inner, 1, -1, inner, top - 0.2, top, slate);
  // rails round the stair opening (the last landing, far left, is where you step out)
  block(0.95, -1, 1.05, 1.05, top, top + 1, wood); block(-1, 0.95, 1.05, 1.05, top, top + 1, wood); block(1, -1.05, 2, -0.95, top, top + 1, wood);
  // parapet and battlements
  for (const s of [-1, 1]) {
    block(-H, s > 0 ? inner : -H, H, s > 0 ? H : -inner, top, top + 1, wall);
    block(s > 0 ? inner : -H, -inner, s > 0 ? H : -inner, inner, top, top + 1, wall);
    for (let i = -2; i <= 2; i++) { block(i * 1.0 - 0.25, s > 0 ? inner : -H, i * 1.0 + 0.25, s > 0 ? H : -inner, top + 1, top + 1.5, wall, false); block(s > 0 ? inner : -H, i * 1.0 - 0.25, s > 0 ? H : -inner, i * 1.0 + 0.25, top + 1, top + 1.5, wall, false); }
  }
  block(-0.4, -0.4, 0.4, 0.4, top, top + 0.05, new THREE.MeshStandardMaterial({ color: 0xd9ad3c, metalness: 0.6, roughness: 0.4 }), false);   // drone pad
  g.add(liftPad(cx, gz + 0.04, cy));

  // ---------- plank door with iron straps in the doorway, swinging outwards (the stair starts just inside)
  const hinge = new THREE.Group(); hinge.position.set(cx - D, gz, cy - H + 0.05); g.add(hinge);
  const iron = new THREE.MeshStandardMaterial({ color: 0x2b2d31, metalness: 0.7, roughness: 0.45 });
  const part = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; hinge.add(o); };
  for (let i = 0; i < 6; i++) part((2 * D) / 6 - 0.008, 2.3, 0.07, wood, (i + 0.5) * ((2 * D) / 6), 1.15);
  for (const h of [0.35, 1.15, 1.95]) for (const z of [-0.042, 0.042]) part(2 * D - 0.12, 0.08, 0.012, iron, D, h, z);
  for (const z of [-0.075, 0.075]) part(0.05, 0.2, 0.05, iron, 2 * D - 0.14, 1.05, z);
  const shut = solidFromRect([cx - D, cy - H, cx + D, cy - H + 0.1], gz, gz + 2.3, 'tower-door');
  world.solids.push(shut);
  let angle = 0;
  const door = {
    open: false, center: [cx, cy - H] as [number, number], floorZ: gz, label: 'Tower',
    toggle() { this.open = !this.open; },
    update(dt: number) {
      angle += ((this.open ? 1.75 : 0) - angle) * Math.min(1, dt * 6);
      hinge.rotation.y = angle;
      shut.off = this.open;
    },
  };
  return { group: g, door, dock: new THREE.Vector3(cx, gz + top + 0.2, cy) };
}
