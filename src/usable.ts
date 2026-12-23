import type { Pt } from './types';

/** Something you use with E: a lift, a chest, a computer, a TV. */
export function usable(center: Pt, floorZ: number, prompt: () => string, use: () => void, update: (dt: number) => void = () => {}, active: () => boolean = () => true) {
  return { open: false, center, floorZ, label: '', get prompt() { return prompt(); }, get active() { return active(); }, toggle: use, update };
}
