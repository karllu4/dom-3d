import * as THREE from 'three';
import type { World } from './physics';
import { FEED_H, FEED_W, caption, tvFeed } from './screens';

/**
 * Camera drone. Flown from any computer: the view becomes the drone's camera. Recording keeps frames of that view,
 * which every TV then plays back in a loop.
 */
const FPS = 8, MAX_FRAMES = 480;          // one minute of footage; the oldest clips make room
interface Clip { frames: HTMLCanvasElement[]; zombies: number; when: string }

export class Drone {
  readonly group = new THREE.Group();
  piloting = false;
  recording = false;
  clips: Clip[] = [];
  private rotors: THREE.Object3D[] = [];
  private keys = new Set<string>();
  private acc = 0;
  private playAcc = 0;
  private frame = 0;
  private clip = 0;
  private saved = new THREE.Quaternion();
  private heading = 0;

  constructor(private dock: THREE.Vector3, private world: World, private groundZ: number, private roofAt: (x: number, y: number) => number) {
    const body = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.4, metalness: 0.6 });
    const red = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xaa1108, emissiveIntensity: 1 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, p: THREE.Object3D = this.group) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; p.add(o); return o; };
    box(0.24, 0.09, 0.3, body, 0, 0, 0);
    box(0.09, 0.09, 0.07, body, 0, -0.07, 0.15); box(0.04, 0.04, 0.02, red, 0, -0.07, 0.19);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      box(0.3, 0.03, 0.04, body, x * 0.16, 0.01, z * 0.16).rotation.y = -x * z * Math.PI / 4;
      const r = new THREE.Group(); r.position.set(x * 0.26, 0.06, z * 0.26); this.group.add(r); this.rotors.push(r);
      box(0.3, 0.008, 0.03, body, 0, 0, 0, r);
    }
    this.group.position.copy(dock);
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  start(camera: THREE.PerspectiveCamera) {
    this.piloting = true; this.group.visible = false; this.keys.clear();
    this.saved.copy(camera.quaternion);
    // look towards the house, a little down
    const p = this.group.position;
    camera.rotation.set(-0.3, Math.atan2(p.x - 7, p.z - 6.5), 0, 'YXZ');
    camera.position.copy(p);
  }

  stop(camera: THREE.PerspectiveCamera) {
    if (!this.piloting) return;
    this.setRecording(false);
    this.piloting = false; this.group.visible = true;
    camera.quaternion.copy(this.saved);
  }

  home() { this.group.position.copy(this.dock); }

  press(code: string) { this.keys.add(code); }

  setRecording(on: boolean, when = '') {
    if (on === this.recording) return;
    this.recording = on;
    if (on) { this.clips.push({ frames: [], zombies: 0, when }); this.acc = 1; }
    else if (!this.clips[this.clips.length - 1]?.frames.length) this.clips.pop();
    else { this.clip = this.clips.length - 1; this.frame = 0; }       // the TVs show the newest footage
  }

  /** move the drone with the keys and put the camera in it */
  fly(dt: number, camera: THREE.PerspectiveCamera) {
    dt = Math.min(dt, 0.05);
    const k = this.keys, p = this.group.position;
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    this.heading = Math.atan2(dir.x, dir.z);
    const f = +(k.has('KeyW') || k.has('ArrowUp')) - +(k.has('KeyS') || k.has('ArrowDown'));
    const s = +(k.has('KeyD') || k.has('ArrowRight')) - +(k.has('KeyA') || k.has('ArrowLeft'));
    const u = +k.has('Space') - +k.has('ShiftLeft');
    const sin = Math.sin(this.heading), cos = Math.cos(this.heading), v = 7 * dt;
    const pos = { x: p.x + (sin * f - cos * s) * v, y: p.z + (cos * f + sin * s) * v };
    this.world.resolve(pos, 0.3, p.y - 0.2, 0.4);                   // bumps into walls
    p.x = THREE.MathUtils.clamp(pos.x, -110, 110); p.z = THREE.MathUtils.clamp(pos.y, -160, 115);
    const g = this.world.groundAt(p.x, p.z, p.y);
    const roof = this.roofAt(p.x, p.z);
    const floor = Math.max(this.groundZ + 0.3, Number.isFinite(g) ? g + 0.3 : -Infinity, Number.isFinite(roof) ? roof + 0.7 : -Infinity);
    p.y = THREE.MathUtils.clamp(p.y + u * 4 * dt, floor, this.groundZ + 35);
    camera.position.copy(p);
  }

  /** call right after the frame has been rendered (the canvas still holds the drone's view) */
  capture(dt: number, source: HTMLCanvasElement, zombiesInView: number, when: string) {
    if (!this.recording) return;
    this.acc += dt;
    if (this.acc < 1 / FPS) return;
    this.acc = 0;
    const c = document.createElement('canvas'); c.width = FEED_W; c.height = FEED_H;
    const g = c.getContext('2d')!;
    const k = Math.max(FEED_W / source.width, FEED_H / source.height);   // fill 16:9, cropping the rest
    g.drawImage(source, (FEED_W - source.width * k) / 2, (FEED_H - source.height * k) / 2, source.width * k, source.height * k);
    g.font = '600 11px monospace'; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 3;
    g.fillText(`DRONE CAM  ${when}`, 8, 15);
    if (zombiesInView) { g.fillStyle = '#7dff7d'; g.fillText(`ZOMBIES IN VIEW: ${zombiesInView}`, 8, FEED_H - 8); }
    const clip = this.clips[this.clips.length - 1];
    clip.frames.push(c);
    clip.zombies = Math.max(clip.zombies, zombiesInView);
    let total = this.clips.reduce((a, x) => a + x.frames.length, 0);
    while (total > MAX_FRAMES && this.clips.length > 1) total -= this.clips.shift()!.frames.length;
    if (total > MAX_FRAMES) clip.frames.shift();
  }

  nextClip() {
    if (!this.clips.length) return 'Nothing recorded yet: use a computer, fly the drone, press R';
    this.clip = (this.clip + 1) % this.clips.length; this.frame = 0;
    const c = this.clips[this.clip];
    return `Recording ${this.clip + 1}/${this.clips.length} · ${c.when} · zombies: ${c.zombies}`;
  }

  /** rotors, and the next frame on the TVs */
  update(dt: number) {
    for (const r of this.rotors) r.rotation.y += dt * (this.piloting ? 40 : 0);
    const shown = this.recording ? this.clips.slice(0, -1) : this.clips;      // not the clip still being filmed
    this.playAcc += dt;
    if (this.playAcc < 1 / FPS || !shown.length) return;
    this.playAcc = 0;
    this.clip %= shown.length;
    const c = shown[this.clip];
    this.frame = (this.frame + 1) % c.frames.length;
    const g = tvFeed.g;
    if (c.frames[this.frame]) g.drawImage(c.frames[this.frame], 0, 0); else caption(g, ['NO SIGNAL']);
    g.fillStyle = '#fff'; g.font = '600 11px monospace'; g.textAlign = 'right';
    g.fillText(`▶ ${this.clip + 1}/${shown.length}`, FEED_W - 8, 15);
    g.textAlign = 'left';
    tvFeed.texture.needsUpdate = true;
  }
}
