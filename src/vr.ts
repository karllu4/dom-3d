import * as THREE from 'three';
import type { Player } from './player';
import { EYE } from './player';
import type { World } from './physics';
import { pointInRing } from './geometry';

/** The browser built into a Meta Quest. */
export const isHeadset = /OculusBrowser|Quest/i.test(navigator.userAgent);

export interface VRButton { label: string; on?: () => boolean; run: () => void }
export interface VRSection { title: string; buttons: VRButton[] }
export interface VRActions {
  light(): void; scene(): void; fly(): void;
  /** operate the door nearest to where the controller points; false when there is none */
  door(dir: THREE.Vector3): boolean;
  menu(): VRSection[];
  started(): void; ended(): void;
}

const SNAP = Math.PI / 6;                  // turn in 30 degree steps: smooth turning makes people sick
const WALK_STICK = 0.75, RUN_STICK = 1;    // stick at the rim: a calm 2 m/s; with the left grip held, a run
const SEATED_LIFT = 0.45;
const W = 1024, H = 830;                   // menu canvas

interface Hand { ctrl: THREE.Group; ray: THREE.Line; pad: Gamepad | null; side: string; was: boolean[] }

/**
 * Walking through the house in a headset (WebXR). The camera hangs on a rig that stands on the player's feet, so the
 * walking, collision, stair and ladder code of Player is reused; real steps in the room move the player too.
 */
export class VR {
  active = false;
  private rig = new THREE.Group();
  private hands: Hand[] = [];
  private head = new THREE.Vector3();
  private anchored = false;
  private seated = false;
  private turned = false;
  private panel: Panel;
  private label: Label;
  private arc: THREE.Line;
  private ring: THREE.Mesh;
  private target: { x: number; y: number; z: number } | null = null;
  private aiming = false;
  private starting = false;
  private flat = { fov: 70, zoom: 1 };

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera,
              private player: Player, private world: World, private act: VRActions) {
    this.rig.name = 'vr-rig';
    for (let i = 0; i < 2; i++) this.hands.push(this.makeHand(i));
    this.panel = new Panel(); this.rig.add(this.panel.mesh);
    this.label = new Label();
    const mat = new THREE.LineBasicMaterial({ color: 0xffffff });
    this.arc = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_POINTS * 3), 3)), mat);
    this.arc.frustumCulled = false;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x55e08a, side: THREE.DoubleSide }));
    this.arc.visible = this.ring.visible = false;
  }

  static async supported() {
    try { return !!(await navigator.xr?.isSessionSupported('immersive-vr')); } catch { return false; }
  }

  async start() {
    if (this.active || this.starting) return;
    this.starting = true;
    try {
      // must be the first thing after the click: browsers only open a session in response to one
      const session = await navigator.xr!.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['layers'] });
      const xr = this.renderer.xr;
      this.flat = { fov: this.camera.fov, zoom: this.camera.zoom };
      session.addEventListener('end', () => setTimeout(() => this.stopped()));   // after three.js has cleaned up
      xr.enabled = true;
      xr.setReferenceSpaceType('local-floor');
      this.active = true; this.anchored = false;
      this.scene.add(this.rig, this.arc, this.ring);
      this.rig.add(this.camera);
      this.camera.add(this.label.mesh);
      this.player.xr = { place: (x, eye, y) => this.place(x, eye, y), face: (yaw) => this.face(yaw) };
      this.player.touch.active = true;
      this.act.started();
      try { await xr.setSession(session); } catch (e) { await session.end().catch(() => {}); throw e; }
      xr.setFoveation(1);
      if (session.supportedFrameRates?.includes(72)) void session.updateTargetFrameRate(72).catch(() => {});
      this.say('Left stick: walk · right stick: turn, forward = teleport\nTrigger: door · A: light · X: menu · Y: fly', 9000);
    } finally { this.starting = false; }
  }

  /** Text floating in front of the eyes (the page's own messages are not visible in a headset). */
  say(text: string, ms = 2500) { if (this.active) this.label.show(text, ms); }

  private stopped() {
    if (!this.active) return;
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    this.active = false;
    this.renderer.xr.enabled = false;
    this.panel.mesh.visible = false; this.label.mesh.visible = false;
    this.aiming = false;
    this.camera.remove(this.label.mesh);
    this.scene.remove(this.rig, this.arc, this.ring);
    this.scene.add(this.camera);
    this.player.xr = null;
    Object.assign(this.player.touch, { x: 0, y: 0, active: false });
    this.camera.scale.setScalar(1);
    this.camera.rotation.set(0, Math.atan2(-d.x, -d.z), 0, 'YXZ');
    Object.assign(this.camera, this.flat);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.act.ended();
  }

  // ---------- rig
  /** Head position relative to the rig's origin, turned with the rig. */
  private headOffset() { return new THREE.Vector3(this.camera.position.x, 0, this.camera.position.z).applyAxisAngle(UP, this.rig.rotation.y); }

  private place(x: number, eye: number, y: number) {
    const o = this.headOffset();
    this.rig.position.set(x - o.x, eye - EYE + (this.seated ? SEATED_LIFT : 0), y - o.z);
  }

  private face(yaw: number) {
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.rig.rotation.y = yaw - e.y;
  }

  private turn(a: number) {
    this.rig.rotation.y += a;
    const o = this.headOffset();                         // turn round the head, not round the middle of the room
    this.rig.position.x = this.player.pos.x - o.x; this.rig.position.z = this.player.pos.y - o.z;
  }

  // ---------- per frame, before Player.update
  update(dt: number) {
    const p = this.player;
    // real steps move the player; the view is never pushed back against the head
    const now = this.camera.position;
    if (this.anchored) {
      const d = new THREE.Vector3(now.x - this.head.x, 0, now.z - this.head.z);
      if (d.length() < 0.5) { d.applyAxisAngle(UP, this.rig.rotation.y); p.pos = { x: p.pos.x + d.x, y: p.pos.y + d.z }; }   // more = the headset was re-centred
    }
    this.head.copy(now); this.anchored = true;

    p.touch.x = p.touch.y = 0;
    let aimed = false;
    for (const h of this.hands) {
      const pad = h.pad; if (!pad) continue;
      const pressed = (i: number) => !!pad.buttons[i]?.pressed;
      const hit = (i: number) => pressed(i) && !h.was[i];
      const x = dead(pad.axes[2] ?? 0), y = dead(pad.axes[3] ?? 0);
      if (h.side === 'left') {
        const k = pressed(1) ? RUN_STICK : WALK_STICK;
        p.touch.x = x * k; p.touch.y = y * k;
        if (hit(4)) this.toggleMenu();
        if (hit(5)) this.act.fly();
      } else {
        if (Math.abs(x) > 0.6 && Math.abs(x) > Math.abs(y)) { if (!this.turned) { this.turned = true; this.turn(-Math.sign(x) * SNAP); } }
        else if (Math.abs(x) < 0.3) this.turned = false;
        if (p.fly) p.feet -= y * 3 * dt;
        else if (y < -0.6 || (this.aiming && y < -0.3)) { aimed = true; this.aim(h); }
        if (hit(4)) this.act.light();
        if (hit(5)) this.act.scene();
      }
      for (let i = 0; i < pad.buttons.length; i++) h.was[i] = pad.buttons[i].pressed;
    }
    if (this.aiming && !aimed) {                           // stick released: go
      if (this.target) p.teleport(this.target.x, this.target.y, this.target.z);
      this.arc.visible = this.ring.visible = false;
    }
    this.aiming = aimed;
    this.hover();
    this.label.update();
  }

  // ---------- teleport
  private aim(h: Hand) {
    const at = new THREE.Vector3(), q = new THREE.Quaternion();
    h.ctrl.getWorldPosition(at); h.ctrl.getWorldQuaternion(q);
    const r = throwArc(this.world, at, new THREE.Vector3(0, 0, -1).applyQuaternion(q));
    this.target = r.target;
    const a = this.arc.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ARC_POINTS; i++) { const v = r.points[Math.min(i, r.points.length - 1)]; a.setXYZ(i, v.x, v.y, v.z); }
    a.needsUpdate = true;
    (this.arc.material as THREE.LineBasicMaterial).color.set(r.target ? 0x55e08a : 0xe05a4a);
    this.arc.visible = true; this.ring.visible = !!r.target;
    if (r.target) this.ring.position.set(r.target.x, r.target.z + 0.02, r.target.y);
  }

  // ---------- controllers and menu
  private makeHand(i: number): Hand {
    const ctrl = this.renderer.xr.getController(i);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.09, 4, 12).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x33363a }));
    body.position.z = 0.05;
    const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    ray.renderOrder = 1002; ray.visible = false;
    ctrl.add(body, ray);
    const h: Hand = { ctrl, ray, pad: null, side: '', was: [] };
    ctrl.addEventListener('connected', (e) => { const s = e.data as XRInputSource; h.pad = s.gamepad ?? null; h.side = s.handedness; h.was = []; });
    ctrl.addEventListener('disconnected', () => { h.pad = null; h.side = ''; });
    ctrl.addEventListener('selectstart', () => this.trigger(h));
    this.rig.add(ctrl);
    return h;
  }

  private trigger(h: Hand) {
    if (!this.active) return;
    if (this.panel.mesh.visible) {
      const b = this.panel.at(h.ctrl)?.button;
      if (b) { b.run(); if (this.active) this.panel.draw(); }
      return;
    }
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(h.ctrl.getWorldQuaternion(new THREE.Quaternion()));
    if (!this.act.door(d)) this.say('No door within reach');
  }

  private hover() {
    const open = this.panel.mesh.visible;
    let over: VRButton | null = null;
    for (const h of this.hands) {
      const hit = open && h.side ? this.panel.at(h.ctrl) : null;
      h.ray.visible = open && !!h.side;
      h.ray.scale.z = hit ? hit.distance : 2;
      over ??= hit?.button ?? null;
    }
    if (open) this.panel.hover(over);
  }

  closeMenu() { this.panel.mesh.visible = false; }

  toggleMenu() {
    const m = this.panel.mesh;
    m.visible = !m.visible;
    if (!m.visible) return;
    const own: VRSection = { title: 'Headset', buttons: [
      { label: 'Sitting down', on: () => this.seated, run: () => { this.seated = !this.seated; } },
      { label: 'Crouch', on: () => this.player.crouch, run: () => this.player.toggleCrouch() },
      { label: 'Close menu', run: () => this.closeMenu() },
      { label: 'Leave VR', run: () => { void this.renderer.xr.getSession()?.end(); } },
    ] };
    this.panel.sections = [...this.act.menu(), own];
    this.panel.draw();
    // in front of the eyes, upright, and it stays there while you look around
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    m.position.copy(this.camera.position).addScaledVector(d, 1.25); m.position.y -= 0.1;
    m.rotation.set(0, Math.atan2(-d.x, -d.z), 0);
    m.updateMatrixWorld(true);
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const dead = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);

// ---------- teleport arc: a thrown ball against the same solids that stop you when walking (plan x, y = world x, z)
const ARC_POINTS = 60;
export function throwArc(world: World, from: THREE.Vector3, dir: THREE.Vector3) {
  const points = [from.clone()];
  const v = dir.clone().multiplyScalar(5.5), dt = 0.03;
  let slid = false;                                                  // a wall or a wardrobe stops the throw once; from there it drops to the floor
  let target: { x: number; y: number; z: number } | null = null;
  const p = from.clone();
  arc: for (let i = 1; i < ARC_POINTS; i++) {
    const q = p.clone().addScaledVector(v, dt);
    v.y -= 9.81 * dt;
    // finer than the picture: a partition wall is only 12 cm thick
    const n = Math.ceil(p.distanceTo(q) / 0.05);
    for (let k = 1; k <= n; k++) {
      const c = p.clone().lerp(q, k / n), last = p.clone().lerp(q, (k - 1) / n);
      const roof = world.roofH(c.x, c.z), roof0 = world.roofH(last.x, last.z);
      if (Number.isFinite(roof) && Number.isFinite(roof0) && (c.y > roof) !== (last.y > roof0)) { points.push(c); return { points, target }; }
      const s = world.solids.find((s) => !s.off && c.y <= s.z1 && c.y >= s.z0 && c.x >= s.bbox[0] && c.x <= s.bbox[2] && c.z >= s.bbox[1] && c.z <= s.bbox[3] && pointInRing(c.x, c.z, s.ring));
      if (!s) continue;
      const landed = last.y >= s.z1 - 0.02;
      if (!landed && !slid) { slid = true; v.x = v.z = 0; p.copy(last); points.push(last); continue arc; }
      points.push(c);
      if (landed && /^(floor|terrace|stair|ground|threshold)$/.test(s.tag ?? '')) {
        const spot = { x: c.x, y: c.z };
        world.resolve(spot, 0.25, s.z1, 1.85);                       // not inside a wall or a wardrobe
        const same = Math.hypot(spot.x - c.x, spot.y - c.z) < 0.5 && Math.abs(world.groundAt(spot.x, spot.y, s.z1) - s.z1) < 0.25;
        if (same && !world.headBlocked(spot.x, spot.y, s.z1, 1.85)) target = { ...spot, z: s.z1 };
      }
      return { points, target };
    }
    p.copy(q); points.push(q);
  }
  return { points, target };
}

// ---------- menu board
class Panel {
  sections: VRSection[] = [];
  mesh: THREE.Mesh;
  private boxes: { b: VRButton; x: number; y: number; w: number; h: number }[] = [];
  private over: VRButton | null = null;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private ray = new THREE.Raycaster();
  constructor() {
    [this.ctx, this.tex] = canvas(W, H);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.0, H / W), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, toneMapped: false }));
    this.mesh.renderOrder = 1001; this.mesh.visible = false;
  }
  at(ctrl: THREE.Object3D): { button: VRButton | null; distance: number } | null {
    this.ray.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
    this.ray.ray.direction.set(0, 0, -1).transformDirection(ctrl.matrixWorld);
    const hit = this.ray.intersectObject(this.mesh, false)[0];
    if (!hit?.uv) return null;
    const x = hit.uv.x * W, y = (1 - hit.uv.y) * H;
    return { distance: hit.distance, button: this.boxes.find((o) => x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h)?.b ?? null };
  }
  hover(b: VRButton | null) { if (b !== this.over) { this.over = b; this.draw(); } }
  draw() {
    const c = this.ctx, pad = 28, gap = 8, cols = 4, bw = (W - 2 * pad - gap * (cols - 1)) / cols, bh = 54;
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(28,27,25,0.96)'; c.beginPath(); c.roundRect(0, 0, W, H, 28); c.fill();
    this.boxes = [];
    let y = pad;
    for (const s of this.sections) {
      c.fillStyle = '#a39d92'; c.font = '600 24px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(s.title, pad, y + 14); y += 34;
      s.buttons.forEach((b, i) => {
        const x = pad + (i % cols) * (bw + gap), by = y + Math.floor(i / cols) * (bh + gap);
        c.fillStyle = b === this.over ? '#b5562b' : b.on?.() ? '#eeeae2' : '#3b3833';
        c.beginPath(); c.roundRect(x, by, bw, bh, 10); c.fill();
        c.fillStyle = b !== this.over && b.on?.() ? '#1c1b19' : '#ffffff'; c.font = '500 22px system-ui, sans-serif'; c.textAlign = 'center';
        c.fillText(b.label, x + bw / 2, by + bh / 2 + 1, bw - 16);
        this.boxes.push({ b, x, y: by, w: bw, h: bh });
      });
      y += Math.ceil(s.buttons.length / cols) * (bh + gap) + 14;
    }
    this.tex.needsUpdate = true;
  }
}

// ---------- message in front of the eyes
class Label {
  mesh: THREE.Mesh;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private until = 0;
  constructor() {
    [this.ctx, this.tex] = canvas(1024, 160);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9 * 160 / 1024), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, toneMapped: false }));
    this.mesh.position.set(0, -0.32, -1.3); this.mesh.renderOrder = 1003; this.mesh.visible = false;
  }
  show(text: string, ms: number) {
    const c = this.ctx, lines = text.split('\n');
    c.clearRect(0, 0, 1024, 160);
    c.font = '500 34px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const w = Math.min(1024, Math.max(...lines.map((l) => c.measureText(l).width)) + 60), h = lines.length * 50 + 30;
    c.fillStyle = 'rgba(20,19,17,0.8)'; c.beginPath(); c.roundRect((1024 - w) / 2, (160 - h) / 2, w, h, 20); c.fill();
    c.fillStyle = '#f4f1ea';
    lines.forEach((l, i) => c.fillText(l, 512, 80 + (i - (lines.length - 1) / 2) * 50, 980));
    this.tex.needsUpdate = true; this.mesh.visible = true; this.until = performance.now() + ms;
  }
  update() { if (this.mesh.visible && performance.now() > this.until) this.mesh.visible = false; }
}

function canvas(w: number, h: number): [CanvasRenderingContext2D, THREE.CanvasTexture] {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return [c.getContext('2d')!, t];
}
