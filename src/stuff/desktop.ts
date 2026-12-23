import { DISCS, type Jukebox } from './audio';
import { GAMES } from './games';
import { ITEMS } from './items';
import type { Overlay } from './overlay';
import { BOX, HI, LO, TYPES, UP, type Voxels } from './voxels';

/** What you see on any computer: the drone, your creation, your photos and music, and whatever you have installed. */
export interface DesktopState {
  overlay: Overlay;
  has: (id: string) => boolean;
  photos: string[];
  jukebox: Jukebox;
  voxels: Voxels;
  flyDrone: () => void;
  say: (m: string) => void;
  /** where the wand lies, for the note on the flash drive */
  note: () => string;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const button = (text: string, onClick: () => void, cls = '') => { const b = el('button', cls, text); b.onclick = () => { onClick(); b.blur(); }; return b; };
const load = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode or full */ } };

export function openDesktop(s: DesktopState) {
  const home = () => openDesktop(s);
  const app = (title: string, render: Parameters<Overlay['show']>[1]) => s.overlay.show(title, render, home);
  s.overlay.show('Computer', (body) => {
    const grid = el('div', 'icons'); body.appendChild(grid);
    const icon = (pic: string, name: string, open: () => void, missing = false) => {
      const b = button('', missing ? () => s.say(`${name} is not installed: look for its disc in the cupboards`) : open, missing ? 'icon off' : 'icon');
      b.append(el('b', '', pic), el('span', '', name));
      grid.appendChild(b);
    };
    icon('🚁', 'Drone', () => { s.overlay.close(); s.flyDrone(); });
    icon('🧊', 'Mini-world', () => app('Mini-world', (b) => builder(b, s.voxels)));
    icon('🖼️', `Photos (${s.photos.length})`, () => app('Photos', (b) => gallery(b, s)));
    icon('🎵', 'Music', () => app('Music', (b) => music(b, s)));
    icon('📝', 'Notepad', () => app('Notepad', notepad), !s.has('app-notepad'));
    icon('🎨', 'Paint', () => app('Paint', paint), !s.has('app-paint'));
    for (const id of Object.keys(GAMES)) {
      const d = ITEMS[id], name = d.name.replace('Game: ', '');
      icon(d.icon, name, () => app(name, GAMES[id]), !s.has(id));
    }
    icon('💾', 'Flash drive', () => app('Flash drive', (b) => { b.append(el('h3', '', 'README.txt'), el('pre', '', s.note())); }), !s.has('drive'));
  });
}

function notepad(body: HTMLElement) {
  const t = el('textarea', 'notepad');
  t.value = load('dom3d.notepad'); t.placeholder = 'Type here. It is saved as you go.';
  t.oninput = () => save('dom3d.notepad', t.value);
  body.appendChild(t);
  setTimeout(() => t.focus(), 0);
}

function paint(body: HTMLElement) {
  const c = el('canvas', 'paint'); c.width = 560; c.height = 360;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  const old = load('dom3d.paint');
  if (old) { const i = new Image(); i.onload = () => g.drawImage(i, 0, 0); i.src = old; }
  let color = '#222222', size = 5, last: [number, number] | null = null;
  const at = (e: PointerEvent): [number, number] => [(e.offsetX * c.width) / c.clientWidth, (e.offsetY * c.height) / c.clientHeight];
  const line = (to: [number, number]) => { g.strokeStyle = color; g.lineWidth = size; g.lineCap = 'round'; g.beginPath(); g.moveTo(...(last ?? to)); g.lineTo(to[0] + 0.01, to[1]); g.stroke(); last = to; };
  c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); last = null; line(at(e)); };
  c.onpointermove = (e) => { if (last) line(at(e)); };
  c.onpointerup = c.onpointercancel = () => { last = null; save('dom3d.paint', c.toDataURL()); };
  const tools = el('div', 'tools');
  for (const col of ['#222222', '#d9362b', '#ef8a21', '#f2cf2e', '#3f9a47', '#2f74c0', '#7a46b0', '#8a5a32', '#ffffff']) {
    const b = button(col === '#ffffff' ? '⌫' : '', () => { color = col; }, 'swatch'); b.style.background = col; tools.appendChild(b);
  }
  for (const [label, n] of [['thin', 2], ['medium', 5], ['thick', 14]] as const) tools.appendChild(button(label, () => { size = n; }));
  tools.appendChild(button('Clear', () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); save('dom3d.paint', c.toDataURL()); }));
  body.append(tools, c);
}

function gallery(body: HTMLElement, s: DesktopState) {
  if (!s.photos.length) { body.appendChild(el('p', '', 'No photos yet. Find the camera, hold it (key 4) and click.')); return; }
  const grid = el('div', 'photos'); body.appendChild(grid);
  for (const src of [...s.photos].reverse()) { const i = el('img'); i.src = src; grid.appendChild(i); }
}

function music(body: HTMLElement, s: DesktopState) {
  const owned = Object.keys(DISCS).filter(s.has);
  if (!owned.length) body.appendChild(el('p', '', 'No music discs yet. Look in the cupboards.'));
  for (const id of owned) body.appendChild(button(`💿 ${DISCS[id].name}`, () => s.say(s.jukebox.disc(id)), 'row'));
  body.appendChild(button('■ Stop', () => s.jukebox.stop(), 'row'));
}

/** your creation from above (one layer at a time, click to build) next to a 3D-looking view of the whole thing */
function builder(body: HTMLElement, v: Voxels) {
  body.appendChild(el('p', '', 'Click a square to place a block, right click (or the eraser) to remove it. The yellow frame is the 6 m mini-world; blocks outside it show only on the plot.'));
  const wrap = el('div', 'builder'); body.appendChild(wrap);
  const N = HI - LO, S = 12;
  const plan = el('canvas'); plan.width = plan.height = N * S;
  const iso = el('canvas'); iso.width = 420; iso.height = 380;
  wrap.append(plan, iso);
  let layer = 0, type: number | null = 0, turn = 0;
  const label = el('b');
  const draw = () => {
    label.textContent = ` Layer ${layer + 1}/${UP} · ${v.blocks.size} blocks `;
    const g = plan.getContext('2d')!;
    g.fillStyle = '#24261f'; g.fillRect(0, 0, plan.width, plan.height);
    for (let x = LO; x < HI; x++) for (let z = LO; z < HI; z++) {
      const here = v.get(x, layer, z), below = layer ? v.get(x, layer - 1, z) : undefined;
      const inBox = x >= 0 && x < BOX && z >= 0 && z < BOX;
      g.globalAlpha = here === undefined && below !== undefined ? 0.3 : 1;          // the layer below shows faintly
      const t = here ?? below;
      g.fillStyle = t === undefined ? (inBox ? '#4a5a3a' : '#353a2e') : `#${TYPES[t].color.toString(16).padStart(6, '0')}`;
      g.fillRect((x - LO) * S, (z - LO) * S, S - 1, S - 1);
    }
    g.globalAlpha = 1; g.strokeStyle = '#ffd23a'; g.strokeRect(-LO * S - 0.5, -LO * S - 0.5, BOX * S, BOX * S);
    drawIso();
  };
  const drawIso = () => {
    const g = iso.getContext('2d')!;
    g.fillStyle = '#bcd9ef'; g.fillRect(0, 0, iso.width, iso.height);
    const mid = BOX / 2;
    const rot = (x: number, z: number): [number, number] => {
      let a = x + 0.5 - mid, b = z + 0.5 - mid;
      for (let i = 0; i < turn; i++) [a, b] = [-b, a];
      return [a, b];
    };
    const cells = [...v.blocks].map(([k, t]) => { const [x, y, z] = k.split(',').map(Number); const [a, b] = rot(x, z); return { a, y, b, t }; });
    const span = Math.max(mid, ...cells.map((c) => Math.max(Math.abs(c.a), Math.abs(c.b)) + 0.5));
    const top = Math.max(BOX / 2, ...cells.map((c) => c.y + 1));
    const u = Math.min(iso.width / (4 * span), iso.height / (2 * span + top * 1.1)) * 0.94;
    const P = (a: number, y: number, b: number): [number, number] => [iso.width / 2 + (a - b) * u, iso.height - 10 - span * u + (a + b) * u * 0.5 - y * u * 1.1];
    const face = (pts: [number, number][], color: number, shade: number, alpha = 1) => {
      g.globalAlpha = alpha;
      g.fillStyle = `rgb(${((color >> 16) & 255) * shade},${((color >> 8) & 255) * shade},${(color & 255) * shade})`;
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.25)'; g.stroke(); g.globalAlpha = 1;
    };
    face([P(-mid, 0, -mid), P(mid, 0, -mid), P(mid, 0, mid), P(-mid, 0, mid)], 0x6fae48, 1);
    for (const { a, y, b, t } of cells.sort((p, q) => p.y - q.y || p.a + p.b - q.a - q.b)) {
      const { color, see } = TYPES[t], alpha = see ? 0.5 : 1, l = a - 0.5, r = a + 0.5, n = b - 0.5, f = b + 0.5;
      face([P(l, y + 1, n), P(r, y + 1, n), P(r, y + 1, f), P(l, y + 1, f)], color, 1, alpha);
      face([P(l, y, f), P(r, y, f), P(r, y + 1, f), P(l, y + 1, f)], color, 0.75, alpha);
      face([P(r, y, n), P(r, y, f), P(r, y + 1, f), P(r, y + 1, n)], color, 0.55, alpha);
    }
  };
  const click = (e: MouseEvent, erase: boolean) => {
    const x = Math.floor((e.offsetX * N) / plan.clientWidth) + LO, z = Math.floor((e.offsetY * N) / plan.clientHeight) + LO;
    v.set(x, layer, z, erase ? null : type); draw();
  };
  plan.onclick = (e) => click(e, type === null);
  plan.oncontextmenu = (e) => { e.preventDefault(); click(e, true); };
  const tools = el('div', 'tools');
  const picks: HTMLButtonElement[] = [];
  const choose = (i: number | null) => { type = i; picks.forEach((b, j) => b.classList.toggle('on', j === (i ?? TYPES.length))); };
  TYPES.forEach((t, i) => { const b = button('', () => choose(i), 'swatch'); b.style.background = `#${t.color.toString(16).padStart(6, '0')}`; b.title = t.name; picks.push(b); tools.appendChild(b); });
  picks.push(button('Eraser', () => choose(null))); tools.appendChild(picks[TYPES.length]);
  tools.append(
    button('Layer ▼', () => { layer = Math.max(0, layer - 1); draw(); }), label,
    button('Layer ▲', () => { layer = Math.min(UP - 1, layer + 1); draw(); }),
    button('⟳ Turn view', () => { turn = (turn + 1) % 4; draw(); }),
    button('Delete all', () => { if (confirm('Delete your whole creation?')) { v.clear(); draw(); } }),
  );
  body.appendChild(tools);
  choose(0); draw();
}
