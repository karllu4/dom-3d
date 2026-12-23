import * as THREE from 'three';
import type { FacadeFeatureJ, HouseJ, NeighbourhoodJ, Pt } from './types';
import { flatGeometry, pointInRing, signedArea } from './geometry';
import { World, solidFromPoly } from './physics';
import { buildHome, frontEdge, type Home } from './interiors';
import { plants, rnd, scatter, type Spot } from './vegetation';

/**
 * The cadastral building plot and its neighbourhood: boundary and parcel lines, roads, neighbour houses on their
 * registered footprints, and what the site photos show around the house (data/neighbourhood.json): winter wood,
 * dry fields, fences, hedges, a shed and a car.
 */
export function buildSurroundings(h: HouseJ, world: World): THREE.Group {
  const g = new THREE.Group();
  g.name = 'surroundings';
  const s = h.surroundings;
  if (!s) return g;
  const d = s.details;
  const gz = h.outside.groundZ;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadows = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.castShadow = shadows;
    g.add(m);
    return m;
  };
  const matte = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 1 });
  /** box lying along the segment a -> b, `thick` across, from height z0 to z1 above the ground */
  const bar = (a: Pt, b: Pt, thick: number, z0: number, z1: number, mat: THREE.Material, shadows = false) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const m = add(new THREE.BoxGeometry(Math.hypot(dx, dy), z1 - z0, thick), mat, shadows);
    m.position.set((a[0] + b[0]) / 2, gz + (z0 + z1) / 2, (a[1] + b[1]) / 2);
    m.rotation.y = -Math.atan2(dy, dx);
    return m;
  };
  const along = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const length = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  const road = matte(0xa89a85), lawn = matte(0x4f7a33), litter = matte(0x6e4a35);
  for (const r of s.roads) add(flatGeometry({ outer: r, holes: [] }, gz + 0.03, true), road);
  for (const r of d.areas.lawns) add(flatGeometry({ outer: r, holes: [] }, gz + 0.02, true), lawn);
  for (const r of s.woods) add(flatGeometry({ outer: r, holes: [] }, gz + 0.02, true), litter);

  const parcelLine = new THREE.MeshBasicMaterial({ color: 0xd8d8d0 });
  for (const r of s.parcels) r.forEach((a, i) => bar(a, r[(i + 1) % r.length], 0.05, 0.035, 0.055, parcelLine));
  const border = new THREE.MeshBasicMaterial({ color: 0xff3b1f });
  s.plot.forEach((a, i) => bar(a, s.plot[(i + 1) % s.plot.length], 0.12, 0.06, 0.08, border));

  // ---------- neighbour houses
  const wall = matte(0xe4e2dc), roof = matte(0x44474c);
  roof.side = THREE.DoubleSide;
  const homes: Home[] = [];
  s.buildings.forEach((ring, i) => {
    const spec = d.houses.find((o) => pointInRing(o.at[0], o.at[1], ring));
    homes.push(house(g, ring, gz, spec, wall, roof, world, i + 1, s.buildings.filter((o) => o !== ring)));
  });
  g.userData.homes = homes;

  // ---------- fences: the plot's wire fence on wooden posts, chain-link, street fences with pillars
  const post = matte(0x7d6e5a), steel = matte(0x8b8f93), slat = matte(0x3d4248), pillar = matte(0xbdbab2);
  const wire = new THREE.LineBasicMaterial({ color: 0x6d6f70, transparent: true, opacity: 0.65 });
  const fence = (a: Pt, b: Pt, postMat: THREE.Material, top: number, wires: number, gap?: (p: Pt) => boolean) => {
    const n = Math.max(1, Math.round(length(a, b) / 2.7));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const p = along(a, b, i / n);
      if (!gap?.(p)) add(new THREE.CylinderGeometry(0.04, 0.05, top + 0.1, 6), postMat, true).position.set(p[0], gz + (top + 0.1) / 2, p[1]);
      if (i === n) break;
      const q = along(a, b, (i + 1) / n);
      if (gap?.(along(a, b, (i + 0.5) / n))) continue;
      for (let k = 1; k <= wires; k++) { const z = gz + (top * k) / wires; pts.push(new THREE.Vector3(p[0], z, p[1]), new THREE.Vector3(q[0], z, q[1])); }
    }
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), wire));
  };
  // the plot fence stays open in front of the garage (plan x 6.5..13.5 on the road side)
  const gate = (p: Pt) => p[1] > 12 && p[0] > 6.5 && p[0] < 13.5;
  s.plot.forEach((a, i) => fence(a, s.plot[(i + 1) % s.plot.length], post, 1.35, 5, gate));
  for (const [a, b] of d.chainlink) fence(a, b, steel, 1.4, 9);
  for (const [a, b] of d.streetFences) {
    const n = Math.max(1, Math.round(length(a, b) / 3.2)), dt = 0.22 / length(a, b);
    for (let i = 0; i <= n; i++) bar(along(a, b, i / n - dt), along(a, b, i / n + dt), 0.4, 0, 1.65, pillar, true);
    for (let i = 0; i < n; i++) {
      if (i % 4 === 2) continue;                                       // gateway
      for (let k = 0; k < 8; k++) bar(along(a, b, i / n + dt), along(a, b, (i + 1) / n - dt), 0.04, 0.3 + k * 0.16, 0.42 + k * 0.16, slat);
    }
  }

  // ---------- thuja hedges, sheds, cars, earth mounds
  const thuja: Spot[] = [];
  for (const [a, b] of d.hedges) {
    const n = Math.round(length(a, b) / 0.75);
    for (let i = 0; i <= n; i++) { const [x, y] = along(a, b, i / n); thuja.push({ x, y, h: 1.7 + rnd(x, y, 4) * 0.4, w: 0.75 }); }
  }
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.5, 1, 9), new THREE.MeshStandardMaterial({ color: 0x2f4a2c, roughness: 1, flatShading: true }), thuja.length);
  const m4 = new THREE.Matrix4();
  thuja.forEach(({ x, y, h: th, w }, i) => cones.setMatrixAt(i, m4.makeScale(w, th, w).setPosition(x, gz + th / 2, y)));
  cones.castShadow = true;
  g.add(cones);
  for (const o of d.sheds) {
    bar(o.from, o.to, o.width, 0, o.height, matte(0x4b4f54), true);
    bar(o.from, o.to, o.width + 0.2, o.height, o.height + 0.1, slat, true);
  }
  const glass = new THREE.MeshStandardMaterial({ color: 0x20262e, roughness: 0.15, metalness: 0.4 }), tyre = matte(0x17181a);
  for (const o of d.cars) {
    const paint = new THREE.MeshStandardMaterial({ color: o.color, roughness: 0.35, metalness: 0.5 });
    bar(o.from, o.to, 1.8, 0.35, 0.9, paint, true);
    bar(along(o.from, o.to, 0.28), along(o.from, o.to, 0.72), 1.65, 0.9, 1.4, glass, true);
    bar(along(o.from, o.to, 0.36), along(o.from, o.to, 0.66), 1.66, 1.4, 1.46, paint);
    const heading = -Math.atan2(o.to[1] - o.from[1], o.to[0] - o.from[0]);
    for (const t of [0.18, 0.82]) {
      const [x, y] = along(o.from, o.to, t);
      const axle = add(new THREE.CylinderGeometry(0.33, 0.33, 1.86, 14).rotateX(Math.PI / 2), tyre, true);
      axle.position.set(x, gz + 0.33, y);
      axle.rotation.y = heading;
    }
  }
  const earth = matte(0x6f6a4c);
  earth.flatShading = true;
  for (const o of d.mounds) {
    const m = add(new THREE.SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), earth, true);
    m.scale.set(o.radius, o.height, o.radius * 0.7);
    m.position.set(o.at[0], gz, o.at[1]);
  }

  // dry grass over the mounds
  const tufts: Spot[] = [];
  for (const o of d.mounds) for (let i = 0; i < 45; i++) {
    const a = rnd(i, o.radius, 1) * Math.PI * 2, r = Math.sqrt(rnd(i, o.radius, 2)) * 0.9;
    const x = o.at[0] + Math.cos(a) * r * o.radius, y = o.at[1] + Math.sin(a) * r * o.radius * 0.7;
    tufts.push({ x, y, h: o.height * Math.sqrt(1 - r * r) + 0.2, w: 0.7 });
  }
  g.add(plants('grass', tufts, gz, false));

  vegetation(g, s.woods, d, s.plot, [...s.roads, ...s.buildings], gz);
  return g;
}

/** Winter wood on the overgrown plots, dry goldenrod and grass on the empty ones, and a far tree line. */
function vegetation(g: THREE.Group, woods: Pt[][], d: NeighbourhoodJ, plot: Pt[], blocked: Pt[][], gz: number) {
  const trees: Record<'pine' | 'birch' | 'oak', Spot[]> = { pine: [], birch: [], oak: [] };
  for (const ring of woods) {
    if (Math.abs(signedArea(ring)) < 1) continue;
    for (const [x, y] of scatter(ring, 2.9, 11, (x, y) => !blocked.some((r) => pointInRing(x, y, r)))) {
      const k = rnd(x, y, 5), t = rnd(x, y, 6);
      if (k < 0.62) { const ht = 3.8 + t * 3.2; trees.pine.push({ x, y, h: ht, w: ht * 0.68 }); }
      else if (k < 0.85) { const ht = 7.5 + t * 3; trees.birch.push({ x, y, h: ht, w: ht * 0.45 }); }
      else { const ht = 3.5 + t * 2.5; trees.oak.push({ x, y, h: ht, w: ht * 0.9 }); }
    }
  }
  // distant tree line closing the horizon
  for (let i = 0; i < 420; i++) {
    const a = (i / 420) * Math.PI * 2, r = 112 + rnd(i, 1, 2) * 14;
    const x = 7 + Math.cos(a) * r, y = 6 + Math.sin(a) * r, ht = 7 + rnd(i, 2, 3) * 4;
    (i % 3 ? trees.pine : trees.birch).push({ x, y, h: ht, w: ht * 0.8 });
  }
  for (const k of ['pine', 'birch', 'oak'] as const) g.add(plants(k, trees[k], gz, true));

  const free = (x: number, y: number) =>
    !blocked.some((r) => pointInRing(x, y, r)) && !(x > -1.8 && x < 15.8 && y > -3 && y < 15) &&   // our house and terrace
    !(x > -1 && x < 16 && y > 9 && y < 21) &&                                                    // sand in front of the garage
    !(x > -6.2 && x < -0.4 && y > 16 && y < 22.3);                                              // the tower
  const gold: Spot[] = [], grass: Spot[] = [];
  const grow = (list: Spot[], pts: Pt[], h0: number, h1: number, w: number) => {
    for (const [x, y] of pts) { const ht = h0 + rnd(x, y, 7) * (h1 - h0); list.push({ x, y, h: ht, w: w * (0.8 + rnd(x, y, 8) * 0.5) }); }
  };
  for (const r of d.areas.goldenrod) grow(gold, scatter(r, 1.15, 21, free), 0.7, 1.25, 1.3);
  for (const r of d.areas.mixed) {
    grow(gold, scatter(r, 2.4, 31, free), 0.5, 1.0, 1.1);
    grow(grass, scatter(r, 1.1, 41, free), 0.25, 0.5, 1.2);
  }
  for (const r of d.areas.grass) grow(grass, scatter(r, 1.15, 51, free), 0.18, 0.45, 1.1);
  grow(grass, scatter(plot, 2.5, 61, free), 0.35, 0.7, 0.9);
  g.add(plants('goldenrod', gold, gz, false), plants('grass', grass, gz, false));
}

/**
 * Footprint split into overlapping maximal rectangles (frame of the longest wall), so L-shaped houses get
 * intersecting roofs. Returns the frame axes and the rectangles [u0, v0, u1, v1].
 */
function roofRects(ring: Pt[]) {
  let u: Pt = [1, 0], len = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > len) { len = l; u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; }
  });
  const v: Pt = [-u[1], u[0]];
  const local = ring.map(([x, y]) => [x * u[0] + y * u[1], x * v[0] + y * v[1]] as Pt);
  const cuts = (i: 0 | 1) => local.map((p) => p[i]).sort((a, b) => a - b).filter((t, k, a) => !k || t - a[k - 1] > 0.4);
  const us = cuts(0), vs = cuts(1);
  const inside = us.slice(1).map((u1, i) => vs.slice(1).map((v1, j) => pointInRing((us[i] + u1) / 2, (vs[j] + v1) / 2, local)));
  const todo = new Set<string>();
  inside.forEach((col, i) => col.forEach((yes, j) => { if (yes) todo.add(`${i},${j}`); }));
  const rects: [number, number, number, number][] = [];
  while (todo.size && rects.length < 4) {
    let best: [number, number, number, number] | null = null, score = 0;
    for (let i0 = 0; i0 < inside.length; i0++) for (let i1 = i0; i1 < inside.length; i1++)
      for (let j0 = 0; j0 < vs.length - 1; j0++) for (let j1 = j0; j1 < vs.length - 1; j1++) {
        let ok = true, fresh = 0;
        for (let i = i0; i <= i1 && ok; i++) for (let j = j0; j <= j1 && ok; j++) {
          ok = inside[i][j];
          if (todo.has(`${i},${j}`)) fresh += (us[i + 1] - us[i]) * (vs[j + 1] - vs[j]);
        }
        const area = (us[i1 + 1] - us[i0]) * (vs[j1 + 1] - vs[j0]);
        if (ok && fresh > 0.5 && fresh + area * 0.01 > score) { score = fresh + area * 0.01; best = [i0, j0, i1, j1]; }
      }
    if (!best) break;
    const [i0, j0, i1, j1] = best;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) todo.delete(`${i},${j}`);
    rects.push([us[i0], vs[j0], us[i1 + 1], vs[j1 + 1]]);
  }
  return { u, v, rects };
}

function house(g: THREE.Group, ring: Pt[], gz: number, spec: NeighbourhoodJ['houses'][number] | undefined,
  wall: THREE.Material, roof: THREE.Material, world: World, id: number, others: Pt[][]): Home {
  const eaveH = spec?.eave ?? 3.1, slope = Math.tan(((spec?.pitch ?? 30) * Math.PI) / 180);
  const gable = spec?.roof === 'gable';
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[]) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const { home, skip } = buildHome(g, world, ring, gz, eaveH, spec, wall, id, others);
  const { u, v, rects } = roofRects(ring);
  let top = gz + eaveH;
  rects.forEach(([u0, v0, u1, v1], n) => {
    const alongU = u1 - u0 >= v1 - v0;
    const A = Math.abs(alongU ? u1 - u0 : v1 - v0) / 2, B = Math.abs(alongU ? v1 - v0 : u1 - u0) / 2;
    const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    const at = (i: number, j: number, z: number) => {
      const a = cu + (alongU ? i : -j), b = cv + (alongU ? j : i);
      return new THREE.Vector3(u[0] * a + v[0] * b, z, u[1] * a + v[1] * b);
    };
    const over = 0.5, eave = gz + eaveH - over * slope + 0.12 + n * 0.004, ridge = eave + (B + over) * slope;
    top = Math.max(top, ridge);
    const E = A + over, F = B + over, r = gable ? E : Math.max(E - F, 0);
    const p = [at(-E, -F, eave), at(E, -F, eave), at(E, F, eave), at(-E, F, eave), at(-r, 0, ridge), at(r, 0, ridge)];
    const tris = [0, 1, 5, 0, 5, 4, 2, 3, 4, 2, 4, 5, ...(gable ? [] : [1, 2, 5, 3, 0, 4])];
    const geo = new THREE.BufferGeometry().setFromPoints(tris.map((i) => p[i]));
    geo.computeVertexNormals();
    add(geo, roof);
    if (gable) for (const side of [-A, A]) {                       // gable triangles in the wall colour
      const tri = new THREE.BufferGeometry().setFromPoints([at(side, -B, gz + eaveH), at(side, B, gz + eaveH), at(side, 0, ridge - 0.08)]);
      tri.computeVertexNormals();
      const m = wall.clone(); m.side = THREE.DoubleSide;
      add(tri, m);
    }
  });
  world.solids.push(solidFromPoly(ring, gz + eaveH, top, 'neighbour'));
  if (spec) facade(g, ring, gz, spec, rects, u, v, eaveH, slope, skip);
  return home;
}

/** Doors, windows, covered terrace and house number on the wall facing our house, plus roof windows above it. */
function facade(g: THREE.Group, ring: Pt[], gz: number, spec: NeighbourhoodJ['houses'][number],
  rects: [number, number, number, number][], u: Pt, v: Pt, eaveH: number, slope: number, skip?: FacadeFeatureJ) {
  const tl0 = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length] as Pt, [0, 0] as Pt);
  const tl = Math.hypot(7 - tl0[0], 7 - tl0[1]), to: Pt = [(7 - tl0[0]) / tl, (7 - tl0[1]) / tl];       // towards our house (plan 7, 7)
  const front = frontEdge(ring);
  const { n } = front;
  const right: Pt = [n[1], -n[0]];                                    // to the viewer's right, looking at the wall
  const flip = (front.b[0] - front.a[0]) * right[0] + (front.b[1] - front.a[1]) * right[1] < 0;
  const [left, end] = flip ? [front.b, front.a] : [front.a, front.b];
  const mat = (color: number, glow = 0) => new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: glow });
  const panel = (t: number, w: number, z0: number, z1: number, m: THREE.Material, depth: number) => {
    const wd = Math.min(w, front.l * 0.9), half = wd / 2 / front.l, tc = Math.min(1 - half, Math.max(half, t));
    const x = left[0] + (end[0] - left[0]) * tc + n[0] * depth, y = left[1] + (end[1] - left[1]) * tc + n[1] * depth;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(wd, z1 - z0, 0.04), m);
    mesh.position.set(x, gz + (z0 + z1) / 2, y);
    mesh.rotation.y = Math.atan2(n[0], n[1]);
    g.add(mesh);
  };
  const doors = { wood: 0x8a5a2e, dark: 0x2c2523, grey: 0x5c6066 };
  for (const f of spec.features as FacadeFeatureJ[]) {
    if (f === skip) continue;                                          // the real front door stands there
    const w = f.w ?? 1, ht = f.h ?? 1.2, sill = f.sill ?? 0;
    if (f.type === 'door') panel(f.t, w, 0, ht, mat(doors[f.color ?? 'dark']), 0.03);
    else if (f.type === 'window') {
      panel(f.t, w + 0.14, sill - 0.07, sill + ht + 0.07, mat(f.frame === 'wood' ? 0x8a5a2e : 0x2b2e33), 0.025);
      panel(f.t, w, sill, sill + ht, f.lit ? mat(0xd9a44a, 0.6) : mat(0x2a3440), 0.045);
    } else if (f.type === 'terrace') {                                // recessed covered terrace: dark opening, deck, chairs
      panel(f.t, w, 0, ht, mat(0x1e1f22), 0.025);
      panel(f.t, w + 0.6, 0, 0.1, mat(0x3b3d40), 0.8);
      for (const dt of [-0.25, 0.2]) panel(f.t + (dt * w) / front.l, 0.7, 0.1, 0.9, mat(0x8f8a82), 0.08);
    } else if (f.type === 'number') {
      const c = document.createElement('canvas'); c.width = 128; c.height = 96;
      const x = c.getContext('2d')!; x.font = 'bold 76px system-ui, sans-serif'; x.fillStyle = '#222'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(f.text ?? '', 64, 52);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      panel(f.t, 0.55, 1.9, 2.3, new THREE.MeshStandardMaterial({ map: t, transparent: true }), 0.04);
    }
  }
  if (!spec.skylights) return;
  // roof windows on the main roof's slope that faces our house
  const [u0, v0, u1, v1] = rects[0];
  const alongU = u1 - u0 >= v1 - v0;
  const axis = alongU ? v : u, ridgeDir = alongU ? u : v;
  const sign = axis[0] * to[0] + axis[1] * to[1] >= 0 ? 1 : -1;
  const half = (alongU ? v1 - v0 : u1 - u0) / 2, mid: Pt = [(u0 + u1) / 2, (v0 + v1) / 2];
  const centre: Pt = [u[0] * mid[0] + v[0] * mid[1], u[1] * mid[0] + v[1] * mid[1]];
  const down = half * 0.45, z = gz + eaveH + (half - down) * slope + 0.2;
  const normal = new THREE.Vector3(axis[0] * sign * slope, 1, axis[1] * sign * slope).normalize();
  for (let i = 0; i < spec.skylights; i++) {
    const side = (i - (spec.skylights - 1) / 2) * 1.0;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, 1.1), mat(0xb9c8d6, 0.15));
    win.position.set(centre[0] + axis[0] * sign * down + ridgeDir[0] * side, z, centre[1] + axis[1] * sign * down + ridgeDir[1] * side);
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(axis[0] * sign, axis[1] * sign));
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    win.quaternion.multiplyQuaternions(tilt, yaw);
    g.add(win);
  }
}
