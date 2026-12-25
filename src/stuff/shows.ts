import { FEED_H as H, FEED_W as W } from '../screens';

/** The television's own programmes, drawn frame by frame: sheep videos, and tutorials presented by a sheep. */
export interface Program { title: string; len: number; draw: (g: CanvasRenderingContext2D, t: number) => void }

type G = CanvasRenderingContext2D;
const oval = (g: G, x: number, y: number, rx: number, ry: number, fill: string) => { g.fillStyle = fill; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); };
const rect = (g: G, x: number, y: number, w: number, h: number, fill: string) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
const text = (g: G, s: string, x: number, y: number, size: number, fill: string, align: CanvasTextAlign = 'center') => {
  g.font = `700 ${size}px system-ui, sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = fill; g.fillText(s, x, y);
};

/** a sheep standing with its feet at (x, y); s = size, dir = 1 faces right, step = leg swing, graze 0..1 lowers the head */
function sheep(g: G, x: number, y: number, s = 1, dir = 1, step = 0, { graze = 0, asleep = false, wool = '#f6f3ea', face = '#3a302a' } = {}) {
  g.save(); g.translate(x, y); g.scale(s * dir, s);
  [-14, -6, 7, 15].forEach((lx, i) => rect(g, lx + Math.sin(step + (i % 2) * Math.PI) * 4, -15, 4, 15, face));
  for (const [cx, cy, r] of [[-14, -26, 12], [-4, -32, 13], [9, -31, 12], [17, -23, 10], [-18, -19, 9], [0, -20, 15], [10, -18, 11]]) oval(g, cx, cy, r, r, wool);
  const hx = 25 + graze * 3, hy = -34 + graze * 24;
  oval(g, hx - 6, hy - 3, 7, 3.5, face); oval(g, hx + 2, hy, 9, 11, face); oval(g, hx + 1, hy - 10, 8, 5, wool);
  if (asleep) rect(g, hx + 2, hy - 3, 7, 1.5, '#fff'); else { oval(g, hx + 5, hy - 2, 2.6, 2.6, '#fff'); oval(g, hx + 6, hy - 2, 1.2, 1.2, '#111'); }
  oval(g, -23, -27, 5, 5, wool);
  g.restore();
}

const ground = (g: G, sky: string, grass: string, y = 130) => { rect(g, 0, 0, W, H, sky); rect(g, 0, y, W, H - y, grass); };
const fence = (g: G, x: number, y: number) => { for (const dx of [-16, 0, 16]) rect(g, x + dx - 2, y - 28, 5, 28, '#8a623c'); rect(g, x - 24, y - 22, 48, 4, '#a9815a'); rect(g, x - 24, y - 11, 48, 4, '#a9815a'); };
const title = (g: G, t: number, s: string) => { if (t < 2.5) { rect(g, 0, 16, W, 30, 'rgba(0,0,0,.5)'); text(g, s, W / 2, 31, 18, '#fff'); } };

export const SHEEP_SHOWS: Program[] = [
  { title: 'Counting Sheep', len: 24, draw(g, t) {
    ground(g, '#141a3c', '#1f3b2a');
    for (let i = 0; i < 40; i++) rect(g, (i * 73) % W, (i * 41) % 100, 2, 2, Math.sin(t * 2 + i) > 0 ? '#fff' : '#8890c0');
    oval(g, 268, 34, 18, 18, '#f7efc2'); oval(g, 277, 29, 15, 15, '#141a3c');
    fence(g, W / 2, 146);
    let n = 0;
    for (let i = 0; i < 9; i++) {
      const x = -40 + (t - i * 2.3) * 70;
      if (x > W / 2) n++;
      if (x < -40 || x > W + 40) continue;
      const d = (x - W / 2) / 55, jump = Math.abs(d) < 1 ? (1 - d * d) * 52 : 0;
      sheep(g, x, 150 - jump, 0.9, 1, jump ? 1.5 : t * 10);
    }
    text(g, `${n}`, 30, 34, 30, '#ffe9a8');
    if (t > 17) text(g, 'z z Z', W / 2 + Math.sin(t) * 6, 60, 22, '#cdd4ff');
    title(g, t, 'Counting Sheep');
  } },
  { title: 'Woolly Disco', len: 20, draw(g, t) {
    const beat = Math.floor(t * 2);
    ground(g, ['#3a1053', '#0f2f57', '#4a1130', '#0f4038'][beat % 4], '#17121f', 120);
    for (let x = 0; x < 8; x++) for (let y = 0; y < 3; y++) rect(g, x * 40 + 1, 122 + y * 20, 38, 18, (x + y + beat) % 3 ? '#2c2440' : `hsl(${(x * 47 + beat * 60) % 360} 80% 55%)`);
    for (let i = 0; i < 5; i++) { g.strokeStyle = `hsla(${i * 72 + t * 90},90%,65%,.35)`; g.lineWidth = 7; g.beginPath(); g.moveTo(W / 2, 26); g.lineTo(W / 2 + Math.sin(t * 1.3 + i * 1.26) * 200, H); g.stroke(); }
    oval(g, W / 2, 26, 17, 17, '#cfd6e0');
    for (let i = 0; i < 9; i++) rect(g, W / 2 - 13 + (i % 3) * 10, 14 + Math.floor(i / 3) * 9, 6, 6, (i + beat) % 2 ? '#fff' : '#8c95a6');
    [[70, '#f6f3ea'], [160, '#ffd7ec'], [250, '#d7ecff']].forEach(([x, wool], i) => {
      const hop = Math.abs(Math.sin(t * Math.PI * 2 + i)) * 16, turn = Math.floor(t + i * 0.7) % 2 ? -1 : 1;
      sheep(g, x as number, 160 - hop, 1.3, turn, t * 12, { wool: wool as string });
    });
    for (let i = 0; i < 4; i++) text(g, i % 2 ? '♪' : '♫', 40 + i * 80 + Math.sin(t * 2 + i) * 10, 80 - ((t * 25 + i * 20) % 60), 20, '#ffe27a');
    title(g, t, 'Woolly Disco');
  } },
  { title: 'A Day on the Meadow', len: 28, draw(g, t) {
    const rain = t > 10 && t < 18;
    ground(g, rain ? '#8b98a8' : '#9fd4f5', rain ? '#4d7b42' : '#6fae48', 110);
    if (t > 18) ['#e5484d', '#f08c2e', '#f2d33c', '#4caf50', '#3b82d6', '#7b52c7'].forEach((c, i) => { g.strokeStyle = c; g.lineWidth = 5; g.beginPath(); g.arc(W / 2, 175, 150 - i * 5, Math.PI, 0); g.stroke(); });
    if (!rain) oval(g, 30 + (t / 28) * 260, 40 - Math.sin((t / 28) * Math.PI) * 18, 15, 15, '#ffd83a');
    for (let i = 0; i < 3; i++) { const x = ((i * 130 + t * 9) % 400) - 40, c = rain ? '#5d6675' : '#fff'; oval(g, x, 36 + i * 9, 30, 11, c); oval(g, x + 16, 30 + i * 9, 18, 13, c); }
    for (let i = 0; i < 30; i++) oval(g, (i * 67) % W, 118 + ((i * 29) % 58), 2, 2, i % 3 ? '#fff' : '#ffd83a');
    [[60, 135, 1], [190, 158, -1], [265, 130, -1]].forEach(([x, y, dir], i) => {
      const walk = Math.sin(t * 0.35 + i * 2) * 28, moving = Math.abs(Math.cos(t * 0.35 + i * 2)) > 0.6;
      sheep(g, x + walk, y, 1.05, dir, moving ? t * 6 : 0, { graze: moving || rain ? 0 : 1 });
    });
    sheep(g, 120 + Math.sin(t * 0.8) * 70, 172 - Math.abs(Math.sin(t * 3)) * 9, 0.6, Math.cos(t * 0.8) > 0 ? 1 : -1, t * 12);        // the lamb
    if (rain) for (let i = 0; i < 70; i++) rect(g, (i * 47 + t * 20) % W, (i * 31 + t * 160) % H, 1.5, 8, '#d5e6ff');
    else { const x = 160 + Math.sin(t * 1.4) * 120, y = 95 + Math.sin(t * 3.1) * 14, f = Math.abs(Math.sin(t * 14)) * 5 + 1; oval(g, x - 3, y, f, 4, '#ff8ac2'); oval(g, x + 3, y, f, 4, '#ff8ac2'); }
    title(g, t, 'A Day on the Meadow');
  } },
  { title: 'The Great Sheep Race', len: 22, draw(g, t) {
    ground(g, '#aadcf3', '#77b552', 60);
    for (let i = 0; i < 3; i++) rect(g, 0, 68 + i * 36, W, 30, '#b98d5c');
    for (let i = 0; i < 6; i++) for (let j = 0; j < 22; j++) rect(g, 290 + (i % 2) * 6, 66 + j * 5 + 0, 6, 5, (i + j) % 2 ? '#111' : '#fff');
    const names = ['Fluff', 'Barbara', 'Woolfgang'];
    names.forEach((name, i) => {
      const u = Math.min(1, Math.max(0, (t - 2) / [15, 13.5, 14.2][i]));
      const x = 30 + u * 270 + Math.sin(t * (2 + i) + i) * 12 * Math.sin(u * Math.PI), run = u > 0 && u < 1;
      sheep(g, x, 94 + i * 36 - (run ? Math.abs(Math.sin(t * 9 + i)) * 4 : 0), 0.75, 1, run ? t * 16 : 0, { wool: ['#f6f3ea', '#f3e3c8', '#e4e4ea'][i] });
      text(g, name, 6, 76 + i * 36, 9, '#3a2a18', 'left');
    });
    if (t > 1 && t < 3) text(g, t < 2 ? 'Ready…' : 'GO!', W / 2, 45, 22, '#1d3b16');
    if (t > 15.6) text(g, 'Barbara wins! Baaa!', W / 2, 40, 20, '#1d3b16');
    title(g, t, 'The Great Sheep Race');
  } },
];

/** tutorial steps, shown on TV (with the sheep presenter) and read out on the radio */
export const TUTORIALS: { title: string; lines: string[] }[] = [
  { title: 'How to use the TV', lines: ['Walk up to any TV and press E.', 'Pick a channel: sheep videos, tutorials or your recordings.', 'All the TVs show the same programme.', 'Press E or Escape to close the menu.'] },
  { title: 'How to use the radio', lines: ['Find the radio in a cupboard.', 'Press Enter to open your bag.', 'Choose On / next station to tune in.', 'Keep choosing it until the radio is off.'] },
  { title: 'Filming with the camera', lines: ['Press 4 to hold the camera.', 'Click to take a photo.', 'Right click, or press R, to start and stop a video.', 'Watch your videos on any TV or computer.'] },
  { title: 'Flash drive and safe', lines: ['Fly the drone and press R to record.', 'On a computer, open Videos and copy a film to the flash drive.', 'Your backpack can go in the safe in the treasure room.', 'Take it out again whenever you like.'] },
];

const wrap = (g: G, s: string, width: number) => {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > width) { out.push(line); line = word; } else line = next;
  }
  return [...out, line];
};

const STEP = 5;                              // seconds per line
export const TUTORIAL_SHOWS: Program[] = TUTORIALS.map(({ title: name, lines }) => ({
  title: name, len: lines.length * STEP,
  draw(g, t) {
    const i = Math.min(lines.length - 1, Math.floor(t / STEP));
    ground(g, '#cdeaf7', '#7ab556', 140);
    rect(g, 0, 0, W, 30, '#24486b'); text(g, name, 10, 16, 15, '#fff', 'left'); text(g, `${i + 1}/${lines.length}`, W - 10, 16, 13, '#bfe0ff', 'right');
    sheep(g, 52, 164, 1.6, 1, 0, { asleep: t % 3 > 2.8 });
    rect(g, 110, 46, 200, 90, '#fff'); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(112, 96); g.lineTo(94, 112); g.lineTo(112, 116); g.fill();
    g.font = '700 15px system-ui, sans-serif';
    const rows = wrap(g, lines[i], 180);
    rows.forEach((row, k) => text(g, row, 210, 91 + (k - (rows.length - 1) / 2) * 20, 15, '#1d2b38'));
  },
}));
