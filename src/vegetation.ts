import * as THREE from 'three';
import type { Pt } from './types';
import { pointInRing } from './geometry';

/** Winter vegetation as seen on the site photos: crossed cut-out planes with textures painted on a canvas. */
export type Plant = 'pine' | 'birch' | 'oak' | 'goldenrod' | 'grass';

/** deterministic 0..1 noise, so the neighbourhood looks the same on every load */
export const rnd = (x: number, y: number, k: number) => { const t = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453; return t - Math.floor(t); };

function paint(kind: Plant): THREE.CanvasTexture {
  const W = 256, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  let seed = kind.length * 7 + kind.charCodeAt(0);
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, color: string) => {
    g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  };
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number, color: string) => {
    const x1 = x + Math.sin(a) * len, y1 = y - Math.cos(a) * len;
    line(x, y, x1, y1, w, color);
    if (depth <= 0) return;
    for (let i = 0; i < 3; i++) branch(x + (x1 - x) * (0.45 + 0.27 * i), y + (y1 - y) * (0.45 + 0.27 * i), a + (r() - 0.5) * 1.7, len * (0.52 + r() * 0.2), Math.max(w * 0.58, 1), depth - 1, color);
  };
  if (kind === 'pine') {
    line(W / 2, H, W / 2, H * 0.12, 9, '#4a3b2e');
    const greens = ['#2f4a37', '#3d5c45', '#4d6e55', '#5d7d62', '#38533e'];
    for (let i = 0; i < 1500; i++) {                       // needle tufts inside a rounded cone
      const t = r(), y = 14 + t * (H - 44), half = 108 * Math.min(1, t * 1.25 + 0.04) * (t > 0.86 ? 1 - (t - 0.86) * 3 : 1);
      const x = W / 2 + (r() * 2 - 1) * half, col = greens[(r() * greens.length) | 0];
      for (let k = 0; k < 7; k++) { const a = r() * Math.PI * 2; line(x, y, x + Math.cos(a) * 11, y + Math.sin(a) * 8, 2, col); }
    }
  } else if (kind === 'birch') {
    line(W / 2, H, W / 2, H * 0.1, 7, '#cfccc4');
    for (let i = 0; i < 16; i++) line(W / 2 - 3, H - r() * H * 0.7, W / 2 + 3, H - r() * H * 0.7, 2, '#55504a');
    for (let i = 0; i < 17; i++) { const y = H * (0.12 + 0.55 * (i / 17)); branch(W / 2, y, (i % 2 ? 1 : -1) * (0.35 + r() * 0.5), 34 + i * 1.6, 2.2, 3, '#7d6c6c'); }
  } else if (kind === 'oak') {
    line(W / 2, H, W / 2, H * 0.55, 11, '#4f453b');
    for (let i = 0; i < 9; i++) branch(W / 2, H * (0.82 - 0.04 * i), (i - 4) * 0.27 + (r() - 0.5) * 0.3, 70, 4, 3, '#5a4f45');
    for (let i = 0; i < 90; i++) { g.fillStyle = r() > 0.5 ? '#8a5a34' : '#9c7040'; g.fillRect(50 + r() * 156, 60 + r() * 150, 4, 3); }
  } else {
    const gold = kind === 'goldenrod';
    const stems = gold ? ['#6e5a48', '#836b53', '#5d4b40'] : ['#b59c6c', '#9a8355', '#c4ae80', '#7f7a4c'];
    for (let i = 0; i < (gold ? 70 : 150); i++) {
      const x = 20 + r() * 216, tx = x + (r() - 0.5) * (gold ? 36 : 110), ty = gold ? 14 + r() * 120 : 60 + r() * 150;
      line(W / 2 + (x - W / 2) * 0.7, H, tx, ty, gold ? 2.6 : 2.2, stems[(r() * stems.length) | 0]);
      if (!gold) continue;
      for (let k = 0; k < 24; k++) {                       // fluffy dry seed heads
        g.fillStyle = r() > 0.4 ? '#c3b497' : '#a6957a';
        g.beginPath(); g.arc(tx + (r() - 0.5) * 24, ty + (r() - 0.3) * 30, 2 + r() * 2.4, 0, Math.PI * 2); g.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Unit plant (1 wide, 1 tall, base at 0): three crossed planes, both sides, all normals up so they shade evenly. */
function crossed(): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], nor: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3, x = Math.cos(a) / 2, z = Math.sin(a) / 2;
    const q = [[-x, 0, -z, 0, 0], [x, 0, z, 1, 0], [x, 1, z, 1, 1], [-x, 1, -z, 0, 1]];
    for (const k of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) { const v = q[k]; pos.push(v[0], v[1], v[2]); uv.push(v[3], v[4]); nor.push(0, 1, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

export interface Spot { x: number; y: number; h: number; w: number }

export function plants(kind: Plant, spots: Spot[], z: number, shadows: boolean): THREE.InstancedMesh {
  const mat = new THREE.MeshLambertMaterial({ map: paint(kind), alphaTest: 0.4 });
  mat.shadowSide = THREE.DoubleSide;
  const mesh = new THREE.InstancedMesh(crossed(), mat, spots.length);
  const m = new THREE.Matrix4(), turn = new THREE.Matrix4(), scale = new THREE.Matrix4();
  spots.forEach(({ x, y, h, w }, i) => {
    m.makeTranslation(x, z, y).multiply(turn.makeRotationY(rnd(x, y, 9) * Math.PI)).multiply(scale.makeScale(w, h, w));
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = shadows;
  return mesh;
}

/** Jittered grid of points inside a ring, limited to the modelled ground. */
export function scatter(ring: Pt[], step: number, k: number, keep: (x: number, y: number) => boolean = () => true): Pt[] {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const out: Pt[] = [];
  for (let gx = Math.max(Math.min(...xs), -75); gx < Math.min(Math.max(...xs), 85); gx += step) {
    for (let gy = Math.max(Math.min(...ys), -75); gy < Math.min(Math.max(...ys), 85); gy += step) {
      const x = gx + rnd(gx, gy, k) * step, y = gy + rnd(gx, gy, k + 1) * step;
      if (pointInRing(x, y, ring) && keep(x, y)) out.push([x, y]);
    }
  }
  return out;
}
