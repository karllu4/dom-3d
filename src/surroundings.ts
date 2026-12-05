import * as THREE from 'three';
import type { HouseJ, Pt } from './types';
import { flatGeometry, pointInRing, signedArea } from './geometry';
import { World, solidFromPoly } from './physics';

/**
 * The cadastral building plot and a deliberately simple neighbourhood (data/surroundings.json):
 * boundary line with corner posts, neighbouring parcel lines, roads, neighbour houses as plain blocks
 * with hip roofs, and low-poly trees on the overgrown plots.
 */
export function buildSurroundings(h: HouseJ, world: World): THREE.Group {
  const g = new THREE.Group();
  g.name = 'surroundings';
  const s = h.surroundings;
  if (!s) return g;
  const gz = h.outside.groundZ;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const matte = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 1 });

  const road = matte(0xa89a85);
  for (const r of s.roads) add(flatGeometry({ outer: r, holes: [] }, gz + 0.03, true), road);

  /** flat strip along every edge of a ring, `w` wide, its top `top` above the ground */
  const outline = (ring: Pt[], w: number, top: number, mat: THREE.Material) => {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const m = add(new THREE.BoxGeometry(Math.hypot(dx, dy) + w, 0.02, w), mat);
      m.position.set((a[0] + b[0]) / 2, gz + top - 0.01, (a[1] + b[1]) / 2);
      m.rotation.y = -Math.atan2(dy, dx);
    });
  };
  const parcelLine = new THREE.MeshBasicMaterial({ color: 0xd8d8d0 });
  for (const r of s.parcels) outline(r, 0.08, 0.055, parcelLine);

  const border = new THREE.MeshBasicMaterial({ color: 0xff3b1f });
  outline(s.plot, 0.18, 0.08, border);
  for (const [x, y] of s.plot) add(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 8), border).position.set(x, gz + 0.55, y);

  const wall = matte(0xd9d5cc), roof = matte(0x4a4c50);
  roof.side = THREE.DoubleSide;
  for (const ring of s.buildings) {
    const { c, u, v, a, b } = orientedRect(ring);
    const at = (i: number, j: number, z: number) => new THREE.Vector3(c[0] + u[0] * i + v[0] * j, z, c[1] + u[1] * i + v[1] * j);
    const eave = gz + 3.2, ridge = eave + b * Math.tan((38 * Math.PI) / 180);
    const body = add(new THREE.BoxGeometry(2 * a, 3.2, 2 * b), wall);
    body.position.copy(at(0, 0, gz + 1.6));
    body.rotation.y = -Math.atan2(u[1], u[0]);
    body.castShadow = true;
    // hip roof over the same rectangle, 40 cm eaves
    const A = a + 0.4, B = b + 0.4, r = Math.max(A - B, 0);
    const p = [at(-A, -B, eave), at(A, -B, eave), at(A, B, eave), at(-A, B, eave), at(-r, 0, ridge), at(r, 0, ridge)];
    const tris = [0, 1, 5, 0, 5, 4, 1, 2, 5, 2, 3, 4, 2, 4, 5, 3, 0, 4];
    const geo = new THREE.BufferGeometry().setFromPoints(tris.map((i) => p[i]));
    geo.computeVertexNormals();
    add(geo, roof).castShadow = true;
    world.solids.push(solidFromPoly([[-a, -b], [a, -b], [a, b], [-a, b]].map(([i, j]) => { const q = at(i, j, 0); return [q.x, q.z] as Pt; }), gz, ridge, 'neighbour'));
  }

  addTrees(g, s.woods, gz);
  return g;
}

/** Rectangle around a footprint, aligned with its longest wall: centre, unit axes u (long) / v, half sizes a >= b. */
function orientedRect(ring: Pt[]) {
  let best: Pt = [1, 0], len = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > len) { len = l; best = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; }
  });
  const span = (d: Pt) => { const t = ring.map((p) => p[0] * d[0] + p[1] * d[1]); return [Math.min(...t), Math.max(...t)]; };
  let u = best, v: Pt = [-best[1], best[0]];
  let [u0, u1] = span(u), [v0, v1] = span(v);
  if (v1 - v0 > u1 - u0) { [u, v] = [v, [-u[0], -u[1]]]; [u0, u1] = span(u); [v0, v1] = span(v); }
  const i = (u0 + u1) / 2, j = (v0 + v1) / 2;
  const c: Pt = [u[0] * i + v[0] * j, u[1] * i + v[1] * j];
  return { c, u, v, a: (u1 - u0) / 2, b: (v1 - v0) / 2 };
}

/** One cone + trunk per ~4.5 m cell inside the wooded plots, jittered the same way on every load. */
function addTrees(g: THREE.Group, woods: Pt[][], gz: number) {
  const rnd = (x: number, y: number, k: number) => { const t = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453; return t - Math.floor(t); };
  const spots: { x: number; y: number; h: number }[] = [];
  const step = 4.5, margin = 1.5;
  for (const ring of woods) {
    if (Math.abs(signedArea(ring)) < 1) continue;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    for (let gx = Math.min(...xs); gx < Math.max(...xs); gx += step) {
      for (let gy = Math.min(...ys); gy < Math.max(...ys); gy += step) {
        const x = gx + rnd(gx, gy, 1) * 2.5, y = gy + rnd(gx, gy, 2) * 2.5;
        const inside = [[0, 0], [margin, 0], [-margin, 0], [0, margin], [0, -margin]].every(([dx, dy]) => pointInRing(x + dx, y + dy, ring));
        if (inside) spots.push({ x, y, h: 4.5 + rnd(gx, gy, 3) * 4 });
      }
    }
  }
  const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7), new THREE.MeshStandardMaterial({ color: 0x46603a, roughness: 1, flatShading: true }), spots.length);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.2, 1, 5), new THREE.MeshStandardMaterial({ color: 0x5c4a38, roughness: 1 }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(({ x, y, h }, i) => {
    crown.setMatrixAt(i, m.makeScale(h * 0.28, h * 0.85, h * 0.28).setPosition(x, gz + h * 0.575, y));
    trunk.setMatrixAt(i, m.makeScale(1, h * 0.2, 1).setPosition(x, gz + h * 0.1, y));
  });
  crown.castShadow = trunk.castShadow = true;
  g.add(crown, trunk);
}
