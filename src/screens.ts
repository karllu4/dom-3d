import * as THREE from 'three';

/** The picture shared by every TV (drone recordings) and by every computer monitor. */
function canvasScreen(w: number, h: number) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: false });
  return { canvas, g, texture, material };
}

export const FEED_W = 320, FEED_H = 180;
export const tvFeed = canvasScreen(FEED_W, FEED_H);
export const monitor = canvasScreen(FEED_W, FEED_H);

export function caption(g: CanvasRenderingContext2D, lines: string[], bg = '#0c1420') {
  g.fillStyle = bg; g.fillRect(0, 0, FEED_W, FEED_H);
  g.fillStyle = '#cfe8ff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((t, i) => {
    g.font = i ? '14px system-ui, sans-serif' : '700 24px system-ui, sans-serif';
    g.fillText(t, FEED_W / 2, FEED_H / 2 - (lines.length - 1) * 14 + i * 28);
  });
}

caption(tvFeed.g, ['NO RECORDINGS', 'Fly the drone from any computer and press R']);
caption(monitor.g, ['DRONE CONTROL', 'E to take off'], '#10261c');

/** flat screen w × h facing +z */
export function screenPlane(w: number, h: number, material: THREE.Material = tvFeed.material) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
}
