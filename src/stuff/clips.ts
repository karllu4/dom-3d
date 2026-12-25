import { FEED_H, FEED_W } from '../screens';

/** Recorded footage (drone or camera): small frames, played back at CLIP_FPS. */
export interface Clip { frames: HTMLCanvasElement[]; zombies: number; when: string }
export const CLIP_FPS = 8;

/** one TV-sized frame of the game canvas (cropped to 16:9) with a label; call right after rendering */
export function grabFrame(source: HTMLCanvasElement, label: string, alert = '') {
  const c = document.createElement('canvas'); c.width = FEED_W; c.height = FEED_H;
  const g = c.getContext('2d')!;
  const k = Math.max(FEED_W / source.width, FEED_H / source.height);
  g.drawImage(source, (FEED_W - source.width * k) / 2, (FEED_H - source.height * k) / 2, source.width * k, source.height * k);
  g.font = '600 11px monospace'; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 3;
  g.fillText(label, 8, 15);
  if (alert) { g.fillStyle = '#7dff7d'; g.fillText(alert, 8, FEED_H - 8); }
  return c;
}
