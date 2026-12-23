import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import type { World } from './physics';
import type { LoftLadder } from './loftLadder';

const RADIUS = 0.22;
const EYE = 1.72, HEIGHT = 1.85; // eye level 172 cm (owner), body ~185 cm
const EYE_CROUCH = 1.0, HEIGHT_CROUCH = 1.15;
const WALK = 2.6, RUN = 5.5;   // m/s: brisk walk, Shift = run
const GRAVITY = 9.81;

export class Player {
  controls: PointerLockControls;
  pos = { x: 0, y: 0 };   // plan position
  feet = 0;
  private vz = 0;
  private eyeSmooth = 0;
  private vel = new THREE.Vector2();            // plan velocity: eased, so starts and stops are not abrupt
  private keys = new Set<string>();
  crouch = false;
  /** flight (Minecraft style: Space up, C down, no gravity) and ghost mode (flight that also passes through every obstacle) */
  fly = false;
  ghost = false;
  flySpeed = 9;
  ladders: LoftLadder[] = [];
  /** eye height override while on a ladder */
  eye: number | null = null;
  /** on-screen joystick (phones): x right, y down, -1..1; `active` = walking without pointer lock */
  touch = { x: 0, y: 0, active: false };

  constructor(public camera: THREE.PerspectiveCamera, dom: HTMLElement, public world: World) {
    this.controls = new PointerLockControls(camera, dom);
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyC' && !this.fly) this.toggleCrouch();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  setFly(on: boolean) { this.fly = on; if (!on) this.ghost = false; this.vz = 0; this.vel.set(0, 0); }
  setGhost(on: boolean) { this.ghost = on; if (on) this.fly = true; }

  toggleCrouch() {
    // don't stand up into a sloped ceiling
    if (this.crouch && this.world.headBlocked(this.pos.x, this.pos.y, this.feet, HEIGHT)) return;
    this.crouch = !this.crouch;
  }

  /** drag-to-look (touch): dx, dy in screen pixels */
  look(dx: number, dy: number) {
    const e = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(this.camera.quaternion);
    e.y -= dx * 0.005;
    e.x = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, e.x - dy * 0.005));
    this.camera.quaternion.setFromEuler(e);
  }

  get height() { return this.crouch && !this.fly ? HEIGHT_CROUCH : HEIGHT; }

  teleport(x: number, y: number, feet: number, yawDeg?: number) {
    for (const l of this.ladders) l.abort(this);
    this.pos = { x, y };
    this.vel.set(0, 0);
    const g = this.world.groundAt(x, y, feet + 0.1);
    this.feet = Number.isFinite(g) ? g : feet;
    this.vz = 0;
    this.eyeSmooth = this.feet + (this.crouch ? EYE_CROUCH : EYE);
    if (yawDeg !== undefined) this.camera.rotation.set(0, (-yawDeg * Math.PI) / 180, 0, 'YXZ');
    this.syncCamera();
  }

  update(dt: number) {
    dt = Math.min(dt, 0.1);       // slow frames still cover the right distance (the sub-steps below prevent tunnelling)
    const k = this.keys;
    let f = 0, s = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) s += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) s -= 1;

    // joystick: analog walk, pushed to the rim = run
    let analog = 1, runStick = false;
    if (this.touch.active && (this.touch.x || this.touch.y)) {
      f -= this.touch.y; s += this.touch.x;
      analog = Math.min(1, Math.hypot(this.touch.x, this.touch.y)); runStick = analog > 0.97;
    }

    const fast = k.has('ShiftLeft') || k.has('ShiftRight');   // run (not in flight, where left Shift flies down)
    if (this.fly) {
      let v = 0;
      if (k.has('Space')) v += 1;
      if (k.has('ShiftLeft')) v -= 1;                                 // left Shift = down
      if (v) { this.feet += v * this.flySpeed * (2 / 3) * dt; this.vz = 0; }
    }
    const view = new THREE.Vector3();
    this.camera.getWorldDirection(view).setY(0).normalize();
    const forward = this.controls.isLocked || this.touch.active ? Math.max(-1, Math.min(1, f)) : 0;
    if (!this.fly && this.ladders.some((l) => l.climb(this, forward, [view.x, view.z], dt))) {
      this.vz = 0;
      this.syncCamera(dt);
      return;
    }
    const want = new THREE.Vector2();
    if ((this.controls.isLocked || this.touch.active) && (f || s)) {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      dir.y = 0;
      dir.normalize();
      const right = new THREE.Vector3(-dir.z, 0, dir.x);
      const mv = dir.multiplyScalar(f).add(right.multiplyScalar(s));
      if (mv.lengthSq() > 0) mv.normalize();
      const speed = (this.fly ? this.flySpeed : fast || runStick ? RUN : WALK) * (this.crouch && !this.fly ? 0.5 : 1) * analog;
      want.set(mv.x * speed, mv.z * speed);
    }
    this.vel.lerp(want, 1 - Math.exp(-dt * (want.lengthSq() ? 14 : 18)));
    if (!want.lengthSq() && this.vel.lengthSq() < 0.01) this.vel.set(0, 0);
    if (this.vel.lengthSq()) {
      // sub-steps so we never tunnel through 12 cm partitions
      const total = this.vel.length() * dt;
      const steps = Math.max(1, Math.ceil(total / 0.04));
      const mx = (this.vel.x * dt) / steps, my = (this.vel.y * dt) / steps;
      for (let i = 0; i < steps; i++) this.step(mx, my);
    }

    // vertical: snap up small steps, fall otherwise
    const ground = this.world.groundAt(this.pos.x, this.pos.y, this.feet);
    if (this.fly) {
      if (!this.ghost && ground > this.feet) this.feet = ground;     // flying never takes you into the floor, ghosts go anywhere
    } else if (ground >= this.feet - 0.001 || (this.vz === 0 && this.feet - ground <= 0.32)) {   // stairs go down as smoothly as up
      this.feet = ground;
      this.vz = 0;
    } else {
      this.vz -= GRAVITY * dt;
      this.feet = Math.max(ground, this.feet + this.vz * dt);
      if (this.feet === ground) this.vz = 0;
    }
    if (!Number.isFinite(this.feet)) this.feet = 0;
    this.syncCamera(dt);
  }

  private step(dx: number, dy: number) {
    if (this.ghost) { this.pos = { x: this.pos.x + dx, y: this.pos.y + dy }; return; }
    const w = this.world;
    const h = this.height;
    // try full move, then each axis (lets you slide along walls and under sloped ceilings)
    for (const [mx, my] of [[dx, dy], [dx, 0], [0, dy]] as const) {
      if (!mx && !my) continue;
      const p = { x: this.pos.x + mx, y: this.pos.y + my };
      const support = w.groundAt(p.x, p.y, this.feet);
      const feet = Math.max(support, this.feet - 0.05);
      w.resolve(p, RADIUS, feet, h);
      if (w.headBlocked(p.x, p.y, feet, h)) continue;
      this.pos = p;
      return;
    }
  }

  private syncCamera(dt = 1) {
    const target = this.feet + (this.eye ?? (this.crouch && !this.fly ? EYE_CROUCH : EYE));
    // ease over steps and crouching; long drops and jumps in position follow directly
    this.eyeSmooth = Math.abs(target - this.eyeSmooth) < 0.8 ? this.eyeSmooth + (target - this.eyeSmooth) * (1 - Math.exp(-dt * 15)) : target;
    this.camera.position.set(this.pos.x, this.eyeSmooth, this.pos.y);
  }

  yaw(): number {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    return Math.atan2(d.z, d.x); // plan angle
  }
}
