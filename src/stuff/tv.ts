import { FEED_H, FEED_W, caption, tvFeed } from '../screens';
import { CLIP_FPS, type Clip } from './clips';
import type { Running } from './games';
import type { Overlay } from './overlay';
import { SHEEP_SHOWS, TUTORIAL_SHOWS, type Program } from './shows';

export interface Channel { name: string; programs: () => Program[] }

export const clipProgram = (title: string, c: Clip): Program => ({
  title, len: c.frames.length / CLIP_FPS,
  draw(g, t) { const f = c.frames[Math.min(c.frames.length - 1, Math.floor(t * CLIP_FPS))]; if (f) g.drawImage(f, 0, 0); else caption(g, ['NO SIGNAL']); },
});

/** One broadcast shared by every TV: it plays through a channel and starts over. */
export class Television {
  private channels: Channel[];
  private channel = 0;
  private index = 0;
  private t = 0;
  private acc = 1;

  constructor(recordings: Channel[]) {
    this.channels = [{ name: 'Sheep videos', programs: () => SHEEP_SHOWS }, { name: 'Tutorials', programs: () => TUTORIAL_SHOWS }, ...recordings];
  }

  play(channel: string, index: number) {
    const c = this.channels.findIndex((x) => x.name === channel);
    if (c < 0) return;
    this.channel = c; this.index = index; this.t = 0; this.acc = 1;
  }

  get now() { return this.channels[this.channel].programs()[this.index]?.title ?? ''; }

  update(dt: number) {
    this.t += dt; this.acc += dt;
    if (this.acc < 0.1) return;
    this.acc = 0;
    let list = this.channels[this.channel].programs();
    if (!list.length) { this.channel = 0; this.index = 0; this.t = 0; list = this.channels[0].programs(); }   // the recording is gone
    if (this.index >= list.length) this.index = 0;
    if (this.t >= list[this.index].len) { this.t = 0; this.index = (this.index + 1) % list.length; }
    const g = tvFeed.g;
    g.save(); list[this.index].draw(g, this.t); g.restore();
    tvFeed.texture.needsUpdate = true;
  }

  /** the window that opens at a TV: what is on, and everything that can be put on */
  menu(overlay: Overlay) {
    overlay.show('Television', (body): Running => {
      const screen = document.createElement('canvas'); screen.width = FEED_W; screen.height = FEED_H; screen.className = 'tv';
      body.appendChild(screen);
      const g = screen.getContext('2d')!;
      const draw = () => g.drawImage(tvFeed.canvas, 0, 0);
      draw();
      const timer = setInterval(draw, 100);
      for (const ch of this.channels) {
        const h = document.createElement('h3'); h.textContent = ch.name; body.appendChild(h);
        const list = ch.programs();
        if (!list.length) { const p = document.createElement('p'); p.textContent = 'Nothing here yet.'; body.appendChild(p); }
        const row = document.createElement('div'); row.className = 'tools'; body.appendChild(row);
        list.forEach((p, i) => { const b = document.createElement('button'); b.textContent = `▶ ${p.title}`; b.onclick = () => { this.play(ch.name, i); b.blur(); body.parentElement!.scrollTop = 0; body.scrollTop = 0; }; row.appendChild(b); });
      }
      return { stop: () => clearInterval(timer) };
    });
  }
}
