import * as THREE from 'three';
import type { World } from '../physics';
import type { Player } from '../player';
import type { Pt } from '../types';
import { Portal } from '../adventure';
import { Jukebox, DISCS } from './audio';
import { CLIP_FPS, grabFrame, type Clip } from './clips';
import { Television, clipProgram } from './tv';
import { openDesktop } from './desktop';
import { ITEMS, WEAPONS, nearestOn, type Cupboard } from './items';
import { MINI, MiniWorld } from './miniworld';
import { Overlay } from './overlay';
import { BLOCK, BOX, TYPES, Voxels, VoxelView } from './voxels';

/** What you carry from the cupboards, what you hold in your hand, the wand's portal and the mini-world. */
export interface Game {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  player: Player;
  house: World;
  /** ground level outside */
  groundZ: number;
  say: (m: string, ms?: number) => void;
  /** open the window: release the mouse; closing takes it back */
  release: () => void;
  grab: () => void;
  /** restore one life; false if already at full health */
  heal: () => boolean;
  /** hit what you are looking at */
  strike: (range: number, damage: number, bolt: boolean) => void;
  flyDrone: () => void;
  droneClips: () => Clip[];
  /** the simulated date and time, printed on films */
  when: () => string;
  /** why the wand will not work here, or null */
  wandBlocked: () => string | null;
  /** open ground of the plot (not inside a building) */
  isOpenGround: (x: number, y: number) => boolean;
}

const MAX_FILM = 480;                        // frames the camera keeps: one minute
export type Held = 'light' | 'weapon' | 'wand' | 'camera' | 'blocks';
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export class Belongings {
  held: Held = 'light';
  inMini = false;
  readonly overlay: Overlay;
  readonly voxels = new Voxels();
  readonly jukebox = new Jukebox();
  readonly mini: MiniWorld;
  readonly photos: string[] = [];
  readonly cupboards: Cupboard[] = [];
  private owned = new Set<string>();
  readonly tv: Television;
  /** films made with the camera */
  private films: { title: string; clip: Clip }[] = [];
  private drive: { title: string; clip: Clip }[] = [];
  private filming: Clip | null = null;
  private filmAcc = 0;
  private filmNo = 0;
  private rec = document.createElement('div');
  /** what is inside the backpack while it lies in the safe */
  private stored: { owned: Set<string>; food: string[]; weapon: string } | null = null;
  private food: string[] = [];
  private weapon = '';
  private block = 2;
  private cool = 0;
  private swing = 0;
  private snap = false;
  private hands = new THREE.Group();
  private miniView: VoxelView;
  private plotView: VoxelView;
  private gate: Portal;
  private back: Portal;
  /** where you stood when you stepped into the mini-world */
  private from = { x: 0, y: 0, feet: 0 };

  constructor(private game: Game) {
    this.overlay = new Overlay({ opened: () => game.release(), closed: () => game.grab() });
    this.mini = new MiniWorld(game.groundZ);
    this.miniView = new VoxelView(this.voxels, this.mini.world, true);
    this.miniView.show([MINI.x, MINI.y], game.groundZ);
    this.plotView = new VoxelView(this.voxels, game.house, false);
    this.mini.group.add(this.miniView.group);
    game.scene.add(this.mini.group, this.plotView.group);
    this.gate = new Portal(game.scene, [0x2fd8a8, 0x7dffd0]);
    this.back = new Portal(game.scene, [0x2fd8a8, 0x7dffd0]);
    this.back.place(MINI.x + MINI.size / 2, MINI.y + 0.35, game.groundZ, 0);
    this.back.group.visible = false;
    game.camera.add(this.hands);
    this.hands.position.set(0.28, -0.24, -0.55);
    const bag = el('button', '', '🎒 Bag'); bag.id = 'bag-btn'; bag.title = 'What you carry (Enter)';
    bag.onclick = () => this.openBag();
    document.body.appendChild(bag);
    const bar = el('div'); bar.id = 'hotbar'; document.body.appendChild(bar);
    this.rec.id = 'rec'; this.rec.className = 'hidden'; document.body.appendChild(this.rec);
    this.jukebox.onSpeech = (line) => game.say(`📻 ${line}`, 5000);
    this.tv = new Television([
      { name: 'Camera videos', programs: () => this.films.map((f) => clipProgram(f.title, f.clip)) },
      { name: 'Drone recordings', programs: () => this.droneFilms().map((f) => clipProgram(f.title, f.clip)) },
      { name: 'Flash drive', programs: () => (this.has('drive') ? this.drive.map((f) => clipProgram(f.title, f.clip)) : []) },
    ]);
    this.render();
  }

  private droneNo = new WeakMap<Clip, number>();
  private droneCount = 0;
  private droneFilms() {
    return this.game.droneClips().map((clip) => {
      let n = this.droneNo.get(clip);
      if (!n) this.droneNo.set(clip, (n = ++this.droneCount));      // a film keeps its number when older ones are dropped
      return { title: `Drone ${n} (${clip.when})`, clip };
    });
  }

  has = (id: string) => this.owned.has(id);

  // ---------- cupboards
  /** an E-usable for a cupboard, to put in the list of doors */
  usable(c: Cupboard) {
    this.cupboards.push(c);
    const { player, house, camera } = this.game;
    const near = (): Pt => nearestOn(c.ring, player.pos.x, player.pos.y);
    return {
      open: false, floorZ: c.floorZ, label: c.name, cupboard: true,
      get center() { return near(); },
      get prompt() { return `open the ${c.name}${c.items.length ? '' : ' (empty)'}`; },
      get active() {
        if (!c.active()) return false;
        const [x, y] = near(), d = Math.hypot(x - player.pos.x, y - player.pos.y);
        if (d > 1.5) return false;
        // not through a wall: the way up to the cupboard's face must be free
        const k = Math.max(0, d - 0.12) / (d || 1);
        const look = new THREE.Vector3(); camera.getWorldDirection(look);
        return look.y < 0.35 && house.lineClear(player.pos.x, player.pos.y, player.pos.x + (x - player.pos.x) * k, player.pos.y + (y - player.pos.y) * k, player.feet, 1.8);
      },
      toggle: () => this.openCupboard(c),
      update() { /* nothing to animate */ },
    };
  }

  private openCupboard(c: Cupboard) {
    this.overlay.show(c.name[0].toUpperCase() + c.name.slice(1), (body) => {
      if (!c.items.length) { body.appendChild(el('p', '', 'Empty.')); return; }
      const list = el('div', 'items'); body.appendChild(list);
      c.items.forEach((id, i) => {
        const d = ITEMS[id], b = el('button', 'row', `${d.icon} ${d.name}`);
        b.onclick = () => { c.items.splice(i, 1); this.take(id); this.openCupboard(c); };
        list.appendChild(b);
      });
      const all = el('button', 'row primary', 'Take everything');
      all.onclick = () => { for (const id of c.items.splice(0)) this.take(id); this.overlay.close(); };
      body.appendChild(all);
    });
  }

  take(id: string) {
    const d = ITEMS[id];
    if (d.kind === 'food') { this.food.push(id); this.game.say(`${d.icon} ${d.name} goes into your bag (Enter)`); }
    else if (this.owned.has(id)) { this.game.say(`You already have the ${d.name.toLowerCase()}`); return; }
    else {
      this.owned.add(id);
      if (d.kind === 'weapon') this.weapon = id;
      const tip: Partial<Record<typeof d.kind, string>> = {
        camera: 'press 4 to hold it · click: photo · right click or R: video', radio: 'switch it on from your bag (Enter)', disc: 'play it from your bag or a computer',
        game: 'now installed on every computer', app: 'now installed on every computer', drive: 'plug it into any computer',
        weapon: 'press 2 to hold it', wand: 'press 3 to hold it, click to open a portal to the mini-world',
      };
      this.game.say(`${d.icon} ${d.name}: ${tip[d.kind]}`, 4500);
    }
    this.render();
  }

  openBag() {
    this.overlay.show('Your bag', (body) => {
      const list = el('div', 'items'); body.appendChild(list);
      const row = (text: string, action?: string, use?: () => void) => {
        const r = el('div', 'bag-row'); r.appendChild(el('span', '', text));
        if (action && use) { const b = el('button', '', action); b.onclick = use; r.appendChild(b); }
        list.appendChild(r);
      };
      const hold = (h: Held, w = '') => { if (w) this.weapon = w; this.setHeld(h); this.overlay.close(); };
      for (const id of new Set(this.food)) {
        const d = ITEMS[id], n = this.food.filter((f) => f === id).length;
        row(`${d.icon} ${d.name}${n > 1 ? ` × ${n}` : ''}`, 'Eat (+1 life)', () => {
          if (!this.game.heal()) { this.game.say('You are at full health (3 lives)'); return; }
          this.food.splice(this.food.indexOf(id), 1); this.game.say(`You eat: ${d.name.toLowerCase()}`); this.openBag();
        });
      }
      for (const id of this.owned) {
        const d = ITEMS[id];
        if (d.kind === 'weapon') row(`${d.icon} ${d.name}`, 'Hold', () => hold('weapon', id));
        else if (d.kind === 'wand') row(`${d.icon} ${d.name}`, 'Hold', () => hold('wand'));
        else if (d.kind === 'camera') row(`${d.icon} ${d.name} · ${this.photos.length} photos`, 'Hold', () => hold('camera'));
        else if (d.kind === 'radio') row(`${d.icon} ${d.name}`, 'On / next station', () => this.game.say(this.jukebox.radio()));
        else if (d.kind === 'disc') row(`${d.icon} ${DISCS[id].name}`, 'Play / stop', () => this.game.say(this.jukebox.disc(id)));
        else row(`${d.icon} ${d.name}`);
      }
      if (this.stored) body.appendChild(el('p', '', 'Your backpack is in the safe in the treasure room. These are the things you picked up since.'));
      if (!this.owned.size && !this.food.length) body.appendChild(el('p', '', 'Nothing yet. Open cupboards and wardrobes with E.'));
      const b = el('div', 'tools'); body.appendChild(b);
      const add = (text: string, f: () => void) => { const x = el('button', '', text); x.onclick = f; b.appendChild(x); };
      add('✋ Bare hand / light (1)', () => hold('light'));
      add('🧱 Building blocks (5)', () => hold('blocks'));
      if (this.has('camera')) add(this.filming ? '■ Stop video' : '● Record video', () => { this.overlay.close(); if (!this.filming) this.setHeld('camera'); this.toggleFilm(); });
      if (!this.inMini && this.voxels.blocks.size) add(this.plotView.shown ? 'Fold the creation away' : 'Unfold my creation here', () => { this.overlay.close(); if (this.plotView.shown) this.plotView.hide(); else this.unfold(); });
    });
  }

  // ---------- the camera's videos
  toggleFilm() {
    if (this.filming) { this.stopFilm(); return; }
    if (this.held !== 'camera') return;
    this.filming = { frames: [], zombies: 0, when: this.game.when() };
    this.filmAcc = 1;
    this.game.say('● Recording video. Right click or R to stop');
    this.showRec();
  }

  private stopFilm() {
    const clip = this.filming;
    if (!clip) return;
    this.filming = null; this.showRec();
    if (!clip.frames.length) return;
    this.films.push({ title: `Video ${++this.filmNo} (${clip.when})`, clip });
    if (this.films.length > 6) this.films.shift();
    this.tv.play('Camera videos', this.films.length - 1);
    this.game.say('Video saved: watch it on any TV or computer', 3500);
  }

  private showRec() {
    this.rec.classList.toggle('hidden', !this.filming);
    if (this.filming) this.rec.textContent = `● REC ${Math.floor(this.filming.frames.length / CLIP_FPS)} s`;
  }

  // ---------- the backpack and the safe
  openSafe(setDoor: (open: boolean) => void, showBackpack: (there: boolean) => void) {
    setDoor(true);
    this.overlay.show('The safe', (body) => {
      body.appendChild(el('p', '', this.stored ? 'Your backpack is inside, with everything you had in it.' : 'Leave your backpack here and its contents are locked away until you take it back.'));
      const b = el('button', 'row primary', this.stored ? '🎒 Take your backpack' : '🎒 Put your backpack in the safe');
      b.onclick = () => {
        if (this.stored) this.takeBackpack(); else this.storeBackpack();
        showBackpack(!!this.stored);
        this.overlay.close();
      };
      body.appendChild(b);
    }, null, () => setDoor(false));
  }

  private storeBackpack() {
    this.stopFilm(); this.jukebox.stop();
    this.stored = { owned: this.owned, food: this.food, weapon: this.weapon };
    this.owned = new Set(); this.food = []; this.weapon = '';
    if (this.held !== 'blocks') this.held = 'light';
    this.render();
    this.game.say('Your backpack is in the safe', 3500);
  }

  private takeBackpack() {
    const s = this.stored!;
    this.stored = null;
    this.owned = new Set([...s.owned, ...this.owned]); this.food = [...s.food, ...this.food]; this.weapon = this.weapon || s.weapon;
    this.render();
    this.game.say('You take your backpack', 3000);
  }

  // ---------- hands
  setHeld(h: Held) {
    const need: Partial<Record<Held, [boolean, string]>> = {
      weapon: [!!this.weapon, 'No weapon yet: look in the cupboards'],
      wand: [this.has('wand'), 'No wand yet: it lies in one of the cupboards'],
      camera: [this.has('camera'), 'No camera yet: look in the cupboards'],
    };
    const n = need[h];
    if (n && !n[0]) { this.game.say(n[1]); return; }
    if (h === 'weapon' && this.held === 'weapon') {                 // pressing 2 again: the next weapon
      const all = Object.keys(WEAPONS).filter(this.has);
      this.weapon = all[(all.indexOf(this.weapon) + 1) % all.length];
    }
    this.held = h;
    if (h !== 'camera') this.stopFilm();
    this.render();
    if (h === 'blocks') this.game.say(`Blocks: left click removes · right click places · 6–9 or [ ] change block (${TYPES[this.block].name})`, 4000);
    else if (h === 'weapon') this.game.say(`${ITEMS[this.weapon].name} in hand`);
  }

  cycleBlock(d: number) { this.block = (this.block + d + TYPES.length) % TYPES.length; this.render(); this.game.say(`Block: ${TYPES[this.block].name}`, 1200); }

  private render() {
    const bar = document.getElementById('hotbar')!;
    const slot = (h: Held, key: string, icon: string, have = true) => `<span class="${this.held === h ? 'on' : ''}${have ? '' : ' off'}"><kbd>${key}</kbd>${icon}</span>`;
    bar.innerHTML = slot('light', '1', '✋') + slot('weapon', '2', this.weapon ? ITEMS[this.weapon].icon : '🗡️', !!this.weapon)
      + slot('wand', '3', '🪄', this.has('wand')) + slot('camera', '4', '📷', this.has('camera'))
      + slot('blocks', '5', `<i style="background:#${TYPES[this.block].color.toString(16).padStart(6, '0')}"></i>`);
    this.model();
  }

  private model() {
    this.hands.clear();
    const M = (c: number, e = 0.15) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, emissive: c, emissiveIntensity: e });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); this.hands.add(o); return o; };
    const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z);
    if (this.held === 'wand') {
      const wood = M(0x5a3a22);
      add(new THREE.CylinderGeometry(0.006, 0.013, 0.36, 8), wood, 0, 0.06, 0);
      add(new THREE.CylinderGeometry(0.017, 0.015, 0.09, 8), M(0x2e1c10), 0, -0.14, 0);
      for (const y of [-0.09, -0.19]) add(new THREE.TorusGeometry(0.017, 0.005, 6, 14), wood, 0, y, 0).rotation.x = Math.PI / 2;
      add(new THREE.SphereGeometry(0.014, 10, 8), M(0x9dffe0, 2), 0, 0.25, 0);
    } else if (this.held === 'camera') {
      box(0.17, 0.11, 0.06, M(0x2b2d31)); add(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 20), M(0x111317), 0, 0, -0.05).rotation.x = Math.PI / 2;
      box(0.04, 0.02, 0.03, M(0xb9bcc0), 0.05, 0.065, 0);
    } else if (this.held === 'blocks') box(0.11, 0.11, 0.11, M(TYPES[this.block].color)).rotation.set(0.35, 0.6, 0);
    else if (this.held === 'weapon' && this.weapon === 'sword') { box(0.045, 0.44, 0.012, M(0xc8ced6), 0, 0.15, 0); box(0.14, 0.03, 0.03, M(0xc9a54a), 0, -0.08, 0); box(0.03, 0.12, 0.03, M(0x5a3a22), 0, -0.155, 0); }
    else if (this.held === 'weapon' && this.weapon === 'spear') { box(0.022, 0.75, 0.022, M(0x7a5530), 0, 0.02, 0); add(new THREE.ConeGeometry(0.035, 0.13, 6), M(0xc8ced6), 0, 0.46, 0); }
    else if (this.held === 'weapon' && this.weapon === 'crossbow') { box(0.05, 0.05, 0.36, M(0x6b3f1f)); box(0.36, 0.025, 0.025, M(0x3c4046), 0, 0.02, -0.15); box(0.012, 0.012, 0.28, M(0xc8ced6), 0, 0.035, -0.08); }
    this.hands.rotation.set(this.held === 'weapon' && this.weapon === 'crossbow' ? 0 : -0.35, 0, 0.15);
  }

  /** a mouse button while walking; true = handled here (otherwise: the light beam / the pickaxe) */
  click(button: number): boolean {
    const dir = new THREE.Vector3(); this.game.camera.getWorldDirection(dir);
    const from = this.game.camera.position;
    if (this.inMini && button === 0 && this.held !== 'camera') { const said = this.mini.pet(from, dir); if (said) { this.game.say(said); return true; } }
    if (this.held === 'blocks') { this.build(button, from, dir); return true; }
    if (this.held === 'camera' && button === 2) { this.toggleFilm(); return true; }
    if (button !== 0) return false;
    if (this.held === 'camera') { this.snap = true; return true; }
    if (this.held === 'wand') { this.cast(dir); return true; }
    if (this.held === 'weapon') {
      if (this.inMini) { this.game.say('No weapons in the mini-world: only friends live here'); return true; }
      if (this.cool > 0) return true;
      const w = WEAPONS[this.weapon];
      this.cool = w.cooldown; this.swing = 0.25;
      this.game.strike(w.range, w.damage, this.weapon === 'crossbow');
      return true;
    }
    return this.inMini;                       // nothing to shoot at in the mini-world
  }

  private build(button: number, from: THREE.Vector3, dir: THREE.Vector3) {
    if (button !== 0 && button !== 2) return;
    const view = this.inMini ? this.miniView : this.plotView;
    if (!this.inMini && !view.shown) { this.unfold(); return; }
    const t = view.aim(from, dir);
    if (!t) return;
    if (button === 0) { this.voxels.set(...t.cell, null); return; }
    const { player } = this.game;
    if (!t.place || view.overlaps(t.place, player.pos.x, player.pos.y, player.feet, player.height)) return;
    this.voxels.set(...t.place, this.block);
  }

  /** put the creation down on the plot in front of you, at full size */
  private unfold() {
    const { camera, player, house, groundZ } = this.game;
    if (player.world !== house) { this.game.say('There is no room to unfold it down here'); return; }
    const d = new THREE.Vector3(); camera.getWorldDirection(d); d.y = 0; d.normalize();
    const size = BOX * BLOCK;
    const cx = player.pos.x + d.x * (size / 2 + 1.5), cy = player.pos.y + d.z * (size / 2 + 1.5);
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      const x = cx - size / 2 + (size * i) / 6, y = cy - size / 2 + (size * j) / 6;
      if (!this.game.isOpenGround(x, y)) { this.game.say('Not enough open ground here (it needs 6 × 6 m on the plot)', 3500); return; }
    }
    this.plotView.show([cx - size / 2, cy - size / 2], groundZ);
    this.game.say('Your creation unfolds. Hold blocks (5) to keep building, past the 6 m too', 4000);
  }

  // ---------- the wand and the mini-world
  private cast(dir: THREE.Vector3) {
    const { player, house, say } = this.game;
    if (this.inMini) { say('Walk into the green portal to go home'); return; }
    const blocked = this.game.wandBlocked();
    if (blocked) { say(blocked); return; }
    const d = dir.clone(); d.y = 0; d.normalize();
    const x = player.pos.x + d.x * 1.7, y = player.pos.y + d.z * 1.7, feet = player.feet;
    const g = house.groundAt(x, y, feet + 0.1), p = { x, y };
    house.resolve(p, 0.45, g, 1.8);
    if (!(Math.abs(g - feet) < 0.5) || Math.hypot(p.x - x, p.y - y) > 0.05 || house.headBlocked(x, y, g, 1.9) || !house.lineClear(player.pos.x, player.pos.y, x, y, feet, 1.8)) { say('No room for a portal there'); return; }
    this.swing = 0.3;
    this.gate.place(x, y, g, Math.atan2(-d.x, -d.z));
    this.from = { x: player.pos.x, y: player.pos.y, feet };          // you come back to where you cast it
    say('A portal to the mini-world opens. Walk into it');
  }

  enterMini() {
    const { player, say, groundZ } = this.game;
    this.inMini = true;
    player.world = this.mini.world;
    player.flySpeed = 2.5;
    player.teleport(MINI.x + MINI.size / 2, MINI.y + 1.9, groundZ, 180);      // far enough from the portal behind for it to arm
    this.back.place(MINI.x + MINI.size / 2, MINI.y + 0.35, groundZ, 0);
    say('The mini-world. 5: blocks · F: fly (Space up, left Shift down) · the green portal behind you leads home', 6000);
  }

  private leaveMini() {
    this.inMini = false;
    const { player } = this.game;
    player.flySpeed = 9;
    player.setFly(false);
  }

  goHome() {
    const { player, house } = this.game;
    this.leaveMini();
    this.gate.placed = false;                 // the portal closes behind you; the wand opens a new one
    player.world = house;
    player.teleport(this.from.x, this.from.y, this.from.feet + 0.05);
  }

  /** every frame; `walking` = on foot (not in the overview or flying the drone) */
  update(dt: number, walking: boolean, underground: boolean) {
    const { player } = this.game;
    this.cool -= dt;
    this.swing = Math.max(0, this.swing - dt);
    if (!walking) this.stopFilm();                  // the drone or the overview takes over the view
    this.tv.update(dt);
    this.hands.visible = walking && this.held !== 'light';
    const s = Math.sin((this.swing / 0.3) * Math.PI);
    this.hands.position.set(0.28, -0.24, -0.55 - s * 0.18);
    // teleported away (menu, caught, navigation): the mini-world is left behind
    if (this.inMini && player.world !== this.mini.world) this.leaveMini();
    this.mini.group.visible = this.back.group.visible = this.inMini;
    this.gate.group.visible = !this.inMini && !underground && this.gate.placed;
    this.plotView.group.visible = !this.inMini && !underground;
    if (this.inMini) {
      this.mini.update(dt);
      if (walking && this.back.update(dt, player.pos.x, player.pos.y, player.feet)) { this.goHome(); this.game.say('Back home'); }
    } else if (walking && player.world === this.game.house && this.gate.update(dt, player.pos.x, player.pos.y, player.feet)) this.enterMini();
  }

  /** call right after rendering: the canvas still holds the frame */
  capture(source: HTMLCanvasElement, dt: number) {
    if (this.filming && !this.overlay.isOpen) {
      this.filmAcc += dt;
      if (this.filmAcc >= 1 / CLIP_FPS) {
        this.filmAcc = 0;
        this.filming.frames.push(grabFrame(source, `CAMERA  ${this.filming.when}`));
        this.showRec();
        if (this.filming.frames.length >= MAX_FILM) this.stopFilm();
      }
    }
    if (!this.snap) return;
    this.snap = false;
    const c = document.createElement('canvas'); c.width = 480; c.height = 270;
    const k = Math.max(c.width / source.width, c.height / source.height);
    c.getContext('2d')!.drawImage(source, (c.width - source.width * k) / 2, (c.height - source.height * k) / 2, source.width * k, source.height * k);
    this.photos.push(c.toDataURL('image/jpeg', 0.85));
    if (this.photos.length > 24) this.photos.shift();
    const f = el('div', 'camera-flash'); document.body.appendChild(f); setTimeout(() => f.remove(), 350);
    this.game.say(`📷 Photo ${this.photos.length} saved. Look at it on any computer`);
  }

  computer() {
    openDesktop({
      overlay: this.overlay, has: this.has, photos: this.photos, jukebox: this.jukebox, voxels: this.voxels,
      videos: () => [...this.films, ...this.droneFilms()], drive: this.drive,
      flyDrone: () => {
        if (this.inMini) return;
        this.game.flyDrone();
      },
      say: (m) => this.game.say(m),
      note: () => {
        const c = this.cupboards.find((x) => x.items.includes('wand'));
        return c ? `If you are reading this, you found my drive.\nI never dared to use the wand. I left it in a ${c.name}, ${c.floorZ > 2 ? 'upstairs' : 'downstairs'}.\nDo not worry about where it leads: there are only animals there.`
          : 'If you are reading this, you found my drive.\nSo you have the wand already. Say hello to the chickens for me.';
      },
    });
  }
}
