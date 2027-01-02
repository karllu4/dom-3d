import * as THREE from 'three';
import type { Openable } from './house';

/**
 * A headset draws everything twice at 72 fps on a phone chip, and the house is ~3000 separate meshes (one draw call each).
 * While a VR session runs, every static mesh is replaced by a copy merged per material; the originals stay in the scene
 * (physics, toggles, colours keep working on them) but sit on a layer no camera renders.
 * Call `bake()` again after anything static is shown, hidden or repainted.
 */
const HIDDEN_LAYER = 31;

const visible = (o: THREE.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };

/** Meshes that move (or swap visibility) when a door, the garage door or the loft ladder is operated: found by operating them all. */
function movingMeshes(root: THREE.Object3D, doors: Openable[]): Set<THREE.Object3D> {
  const snap = () => {
    root.updateMatrixWorld(true);
    const m = new Map<THREE.Object3D, string>();
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) m.set(o, o.matrixWorld.elements.map((v) => v.toFixed(5)).join() + visible(o)); });
    return m;
  };
  const flip = () => { for (const d of doors) { d.toggle(); d.update(10); } };
  const before = snap(); flip();
  const after = snap(); flip();
  root.updateMatrixWorld(true);
  return new Set([...before].filter(([o, k]) => after.get(o) !== k).map(([o]) => o));
}

/** Untextured, opaque, unmodified materials differ only in colour: those can share one material and carry the colour per vertex. */
const isPlain = (m: THREE.Material): m is THREE.MeshStandardMaterial => {
  const s = m as THREE.MeshStandardMaterial;
  return m.type === 'MeshStandardMaterial' && !m.transparent && !s.map && !s.normalMap && !s.bumpMap && !s.roughnessMap && !s.metalnessMap && !s.aoMap
    && !s.emissiveMap && s.emissive.getHex() === 0 && !s.vertexColors && !s.polygonOffset && !Object.hasOwn(m, 'onBeforeCompile');
};

interface Part { mesh: THREE.Mesh; start: number; count: number; color: THREE.Color | null }
interface Batch { material: THREE.Material; depth?: THREE.Material; cast: boolean; receive: boolean; renderOrder: number; parts: Part[] }

export class StaticBake {
  private group = new THREE.Group();
  private hidden: THREE.Object3D[] = [];
  private moving: Set<THREE.Object3D> | null = null;
  private plain = new Map<string, THREE.MeshStandardMaterial>();   // kept between bakes, so their shaders compile once

  constructor(scene: THREE.Scene, private root: THREE.Object3D, private doors: Openable[], private groundZ: number) {
    this.group.name = 'vr-bake';
    scene.add(this.group);
  }

  bake() {
    this.restore();
    this.moving ??= movingMeshes(this.root, this.doors);
    this.root.updateMatrixWorld(true);
    const batches = new Map<string, Batch>();
    this.root.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || (m as unknown as THREE.SkinnedMesh).isSkinnedMesh || this.moving!.has(m)) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((q) => q.transparent)) return;                // blended surfaces are sorted one by one
      const g = m.geometry, total = g.index ? g.index.count : g.attributes.position.count;
      const groups = Array.isArray(m.material) ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
      const cell = this.cell(m);
      for (const gr of groups) {
        const src = mats[gr.materialIndex ?? 0];
        if (!src || !src.visible) continue;
        const shared = isPlain(src);
        const material = shared ? this.plainFor(src) : src;
        const key = [material.uuid, cell, m.castShadow, m.receiveShadow, m.renderOrder, m.customDepthMaterial?.uuid].join();
        let b = batches.get(key);
        if (!b) batches.set(key, b = { material, depth: m.customDepthMaterial, cast: m.castShadow, receive: m.receiveShadow, renderOrder: m.renderOrder, parts: [] });
        b.parts.push({ mesh: m, start: gr.start, count: Math.min(gr.count, total - gr.start), color: shared ? src.color : null });
      }
      this.hidden.push(m);
    });
    for (const m of this.hidden) m.layers.set(HIDDEN_LAYER);
    for (const b of batches.values()) this.group.add(merge(b));
  }

  restore() {
    for (const m of this.hidden) m.layers.set(0);
    this.hidden.length = 0;
    for (const m of this.group.children) (m as THREE.Mesh).geometry.dispose();
    this.group.clear();
  }

  /** Splits the merged meshes so the ones out of view are still culled: ground floor, attic, and four quarters of the surroundings. */
  private cell(m: THREE.Mesh): string {
    m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
    const c = m.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(m.matrixWorld);
    if (c.x > -3 && c.x < 17 && c.z > -3 && c.z < 16) return c.y > this.groundZ + 3.1 ? 'up' : 'down';
    return `${c.x > 7}${c.z > 6.5}`;
  }

  private plainFor(s: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    const rough = +s.roughness.toFixed(1), metal = +s.metalness.toFixed(1);
    const key = [rough, metal, s.side, s.flatShading].join();
    let m = this.plain.get(key);
    if (!m) this.plain.set(key, m = new THREE.MeshStandardMaterial({ roughness: rough, metalness: metal, side: s.side, flatShading: s.flatShading, vertexColors: true }));
    return m;
  }
}

/** One mesh in world coordinates from all parts of a batch. */
function merge(b: Batch): THREE.Mesh {
  const n = b.parts.reduce((s, p) => s + p.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = b.parts[0].color ? new Float32Array(n * 3) : null;
  const index = new Uint32Array(n);
  const nm = new THREE.Matrix3();
  let used = 0, k = 0;
  for (const p of b.parts) {
    const g = p.mesh.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index;
    const e = p.mesh.matrixWorld.elements, q = nm.getNormalMatrix(p.mesh.matrixWorld).elements;
    const seen = new Int32Array(P.count).fill(-1);
    for (let i = p.start; i < p.start + p.count; i++) {
      const a = I ? I.getX(i) : i;
      let t = seen[a];
      if (t < 0) {
        t = seen[a] = used++;
        const x = P.getX(a), y = P.getY(a), z = P.getZ(a), o = t * 3;
        pos[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        pos[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        pos[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (N) {
          const u = N.getX(a), v = N.getY(a), w = N.getZ(a);
          const nx = q[0] * u + q[3] * v + q[6] * w, ny = q[1] * u + q[4] * v + q[7] * w, nz = q[2] * u + q[5] * v + q[8] * w;
          const l = Math.hypot(nx, ny, nz) || 1;
          nor[o] = nx / l; nor[o + 1] = ny / l; nor[o + 2] = nz / l;
        }
        if (U) { uv[t * 2] = U.getX(a); uv[t * 2 + 1] = U.getY(a); }
        if (col) p.color!.toArray(col, o);
      }
      index[k++] = t;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, used * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(0, used * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv.slice(0, used * 2), 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col.slice(0, used * 3), 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const m = new THREE.Mesh(g, b.material);
  m.castShadow = b.cast; m.receiveShadow = b.receive; m.renderOrder = b.renderOrder;
  if (b.depth) m.customDepthMaterial = b.depth;
  m.matrixAutoUpdate = false;
  return m;
}
