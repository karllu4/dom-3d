/** The computer games found in the cupboards. Each builds into `root`; keys arrive as KeyboardEvent codes. */
export interface Running { key?: (code: string) => void; stop?: () => void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const button = (text: string, onClick: () => void, cls = '') => { const b = el('button', cls, text); b.onclick = () => { onClick(); b.blur(); }; return b; };
function canvas(root: HTMLElement, w: number, h: number) {
  const c = el('canvas', 'game'); c.width = w; c.height = h; root.appendChild(c);
  return { c, g: c.getContext('2d')! };
}
function status(root: HTMLElement) { const s = el('p', 'game-status'); root.appendChild(s); return s; }
function pad(root: HTMLElement, keys: [string, string][], press: (code: string) => void) {
  const row = el('div', 'pad');
  for (const [label, code] of keys) row.appendChild(button(label, () => press(code)));
  root.appendChild(row);
}
const DIRS: Record<string, [number, number]> = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };

export function snake(root: HTMLElement): Running {
  const N = 18, S = 20;
  const info = status(root);
  const { g } = canvas(root, N * S, N * S);
  let body: [number, number][] = [], dir: [number, number] = [1, 0], next = dir, food: [number, number] = [12, 9], dead = false, score = 0;
  const place = () => { do food = [Math.floor(Math.random() * N), Math.floor(Math.random() * N)]; while (body.some((p) => p[0] === food[0] && p[1] === food[1])); };
  const reset = () => { body = [[5, 9], [4, 9], [3, 9]]; dir = next = [1, 0]; dead = false; score = 0; place(); };
  const draw = () => {
    g.fillStyle = '#1d2b1a'; g.fillRect(0, 0, N * S, N * S);
    g.fillStyle = '#e0473c'; g.fillRect(food[0] * S + 3, food[1] * S + 3, S - 6, S - 6);
    body.forEach(([x, y], i) => { g.fillStyle = i ? '#7dbb52' : '#c4ea8f'; g.fillRect(x * S + 1, y * S + 1, S - 2, S - 2); });
    info.textContent = dead ? `Game over · score ${score} · Space to restart` : `Score ${score} · arrows or WASD`;
  };
  const press = (code: string) => {
    if (dead && code === 'Space') { reset(); draw(); return; }
    const d = DIRS[code];
    if (d && (d[0] !== -dir[0] || d[1] !== -dir[1])) next = d;
  };
  reset(); draw();
  const timer = setInterval(() => {
    if (dead) return;
    dir = next;
    const head: [number, number] = [body[0][0] + dir[0], body[0][1] + dir[1]];
    const eats = head[0] === food[0] && head[1] === food[1];
    dead = head[0] < 0 || head[1] < 0 || head[0] >= N || head[1] >= N || body.slice(0, eats ? body.length : -1).some((p) => p[0] === head[0] && p[1] === head[1]);
    if (!dead) { body.unshift(head); if (eats) { score++; place(); } else body.pop(); }
    draw();
  }, 130);
  pad(root, [['←', 'ArrowLeft'], ['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['→', 'ArrowRight'], ['Restart', 'Space']], press);
  return { key: press, stop: () => clearInterval(timer) };
}

export function bricks(root: HTMLElement): Running {
  const W = 420, H = 340;
  const info = status(root);
  const { c, g } = canvas(root, W, H);
  let paddle = W / 2, ball = { x: 0, y: 0, vx: 0, vy: 0 }, wall: boolean[] = [], lives = 3, moving = false;
  const serve = () => { ball = { x: paddle, y: H - 30, vx: 0, vy: 0 }; moving = false; };
  const reset = () => { wall = Array(40).fill(true); lives = 3; serve(); };
  const launch = () => { if (lives <= 0 || !wall.some(Boolean)) reset(); else if (!moving) { ball.vx = (Math.random() < 0.5 ? -1 : 1) * 2.6; ball.vy = -3.4; moving = true; } };
  const press = (code: string) => { if (code === 'Space') launch(); const d = DIRS[code]; if (d) paddle = Math.max(35, Math.min(W - 35, paddle + d[0] * 36)); };
  c.onpointermove = (e) => { paddle = Math.max(35, Math.min(W - 35, (e.offsetX * W) / c.clientWidth)); };
  c.onclick = launch;
  reset();
  let frame = 0;
  const tick = () => {
    frame = requestAnimationFrame(tick);
    if (moving) {
      ball.x += ball.vx; ball.y += ball.vy;
      if (ball.x < 6 || ball.x > W - 6) ball.vx *= -1;
      if (ball.y < 6) ball.vy *= -1;
      if (ball.vy > 0 && ball.y > H - 24 && ball.y < H - 14 && Math.abs(ball.x - paddle) < 40) { ball.vy *= -1; ball.vx = (ball.x - paddle) / 9; }
      const col = Math.floor(ball.x / (W / 8)), row = Math.floor((ball.y - 30) / 20), i = row * 8 + col;
      if (row >= 0 && row < 5 && wall[i]) { wall[i] = false; ball.vy *= -1; if (!wall.some(Boolean)) moving = false; }
      if (ball.y > H) { lives--; serve(); }
    } else ball.x = paddle;
    g.fillStyle = '#14161c'; g.fillRect(0, 0, W, H);
    wall.forEach((on, i) => { if (!on) return; g.fillStyle = ['#c0553a', '#d98a3d', '#d9c04a', '#6fa85a', '#4a86b8'][Math.floor(i / 8)]; g.fillRect((i % 8) * (W / 8) + 2, 30 + Math.floor(i / 8) * 20 + 2, W / 8 - 4, 16); });
    g.fillStyle = '#eee'; g.fillRect(paddle - 35, H - 18, 70, 8); g.beginPath(); g.arc(ball.x, ball.y, 6, 0, 7); g.fill();
    info.textContent = !wall.some(Boolean) ? 'The wall is down! Click or Space to play again' : lives <= 0 ? 'No balls left · click or Space to restart' : `Balls ${lives} · mouse or arrows · click / Space to serve`;
  };
  tick();
  pad(root, [['←', 'ArrowLeft'], ['Serve', 'Space'], ['→', 'ArrowRight']], press);
  return { key: press, stop: () => cancelAnimationFrame(frame) };
}

export function pairs(root: HTMLElement): Running {
  const info = status(root), grid = el('div', 'cards');
  root.appendChild(grid);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deal = () => {
    clearTimeout(timer); grid.replaceChildren();
    const faces = ['🐶', '🐱', '🐔', '🐰', '🌲', '🍎', '🏠', '🔑'];
    const deck = [...faces, ...faces].map((f) => ({ f, k: Math.random() })).sort((a, b) => a.k - b.k);
    let open: HTMLButtonElement[] = [], moves = 0, found = 0;
    const say = () => { info.textContent = found === 8 ? `All pairs found in ${moves} moves!` : `Moves ${moves} · pairs ${found}/8`; };
    for (const { f } of deck) {
      const b = button('?', () => {
        if (open.length === 2 || b.textContent !== '?') return;
        b.textContent = f; open.push(b);
        if (open.length < 2) return;
        moves++;
        if (open[0].textContent === open[1].textContent) { found++; open = []; }
        else timer = setTimeout(() => { for (const o of open) o.textContent = '?'; open = []; }, 800);
        say();
      }, 'card');
      grid.appendChild(b);
    }
    say();
  };
  root.appendChild(button('New deal', deal));
  deal();
  return { stop: () => clearTimeout(timer) };
}

export function mines(root: HTMLElement): Running {
  const N = 9, MOLES = 10;
  const info = status(root), grid = el('div', 'field');
  root.appendChild(grid);
  let flagging = false;
  const deal = () => {
    grid.replaceChildren();
    const mole = Array<boolean>(N * N).fill(false), open = Array<boolean>(N * N).fill(false), cells: HTMLButtonElement[] = [];
    let placed = false, over = false;
    const near = (i: number) => {
      const x = i % N, y = Math.floor(i / N), out: number[] = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && x + dx >= 0 && x + dx < N && y + dy >= 0 && y + dy < N) out.push((y + dy) * N + x + dx);
      return out;
    };
    const flag = (i: number) => { if (!over && !open[i]) cells[i].textContent = cells[i].textContent ? '' : '🚩'; };
    const dig = (i: number) => {
      if (over || open[i] || cells[i].textContent === '🚩') return;
      if (!placed) {                                       // the first dig is always safe
        placed = true;
        let n = 0;
        while (n < MOLES) { const j = Math.floor(Math.random() * N * N); if (j !== i && !mole[j]) { mole[j] = true; n++; } }
      }
      if (mole[i]) { over = true; mole.forEach((m, j) => { if (m) cells[j].textContent = '🐾'; }); info.textContent = 'You dug into a molehill!'; return; }
      open[i] = true; cells[i].classList.add('open');
      const n = near(i).filter((j) => mole[j]).length;
      cells[i].textContent = n ? String(n) : '';
      if (!n) near(i).forEach(dig);
      if (open.filter(Boolean).length === N * N - MOLES) { over = true; info.textContent = 'Lawn cleared, no mole disturbed!'; }
    };
    for (let i = 0; i < N * N; i++) {
      const b = button('', () => (flagging ? flag(i) : dig(i)));
      b.oncontextmenu = (e) => { e.preventDefault(); flag(i); };
      cells.push(b); grid.appendChild(b);
    }
    info.textContent = `${MOLES} molehills hidden · right click to flag`;
  };
  const toggle = button('Flag mode: off', () => { flagging = !flagging; toggle.textContent = `Flag mode: ${flagging ? 'on' : 'off'}`; });
  root.append(toggle, button('New field', deal));
  deal();
  return {};
}

export const GAMES: Record<string, (root: HTMLElement) => Running> = { 'game-snake': snake, 'game-bricks': bricks, 'game-pairs': pairs, 'game-mines': mines };
