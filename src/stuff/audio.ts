import { TUTORIALS } from './shows';

/** The radio and the music discs: original little tunes synthesised with WebAudio (no sound files). */
interface Tune { name: string; bpm: number; root: number; scale: number[]; wave: OscillatorType; seed: number; bass: number[] }

const MAJOR = [0, 2, 4, 7, 9], MINOR = [0, 3, 5, 7, 10];
export const DISCS: Record<string, Tune> = {
  'disc-morning': { name: 'Morning on the Plot', bpm: 96, root: 60, scale: MAJOR, wave: 'triangle', seed: 11, bass: [0, -5, -3, -7] },
  'disc-pines': { name: 'Young Pines', bpm: 72, root: 57, scale: MINOR, wave: 'sine', seed: 23, bass: [0, -4, -2, -5] },
  'disc-night': { name: 'Night Shift', bpm: 110, root: 52, scale: MINOR, wave: 'square', seed: 5, bass: [0, 0, -2, 3] },
  'disc-polka': { name: 'Kitchen Polka', bpm: 144, root: 65, scale: MAJOR, wave: 'sawtooth', seed: 41, bass: [0, 7, 0, 5] },
};
const STATIONS: Tune[] = [
  { name: 'Radio Osielsko', bpm: 104, root: 62, scale: MAJOR, wave: 'triangle', seed: 71, bass: [0, 5, 7, 5] },
  { name: 'Slow Evenings FM', bpm: 66, root: 55, scale: MINOR, wave: 'sine', seed: 93, bass: [0, -2, -4, -2] },
  { name: 'Workshop Beat', bpm: 126, root: 50, scale: MINOR, wave: 'square', seed: 17, bass: [0, 0, 3, 5] },
];

export class Jukebox {
  private ctx: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private out: GainNode | null = null;
  private station = -1;
  playing: string | null = null;
  /** shows what the radio is saying */
  onSpeech: (line: string) => void = () => {};

  stop() {
    clearInterval(this.timer); this.timer = undefined;
    this.out?.disconnect(); this.out = null;
    this.playing = null; this.station = -1;
    globalThis.speechSynthesis?.cancel();
  }

  /** off → three music stations → the tutorial hour → off; returns what to tell the player */
  radio() {
    const next = this.station + 1;
    this.stop();
    if (next > STATIONS.length) return 'Radio off';
    this.station = next;
    if (next === STATIONS.length) { this.tutorials(); return '📻 Tutorial Hour'; }
    this.start(STATIONS[next], 'radio');
    return `📻 ${STATIONS[next].name}`;
  }

  disc(id: string) {
    const again = this.playing === id;
    this.stop();
    if (again) return 'Music stopped';
    this.start(DISCS[id], id);
    return `♪ ${DISCS[id].name}`;
  }

  private tutorials() {
    this.playing = 'radio';
    const lines = TUTORIALS.flatMap((t) => [`${t.title}.`, ...t.lines]);
    let i = 0;
    const next = () => {
      const line = lines[i++ % lines.length];
      this.onSpeech(line);
      const voice = globalThis.speechSynthesis;
      if (voice) { voice.cancel(); const u = new SpeechSynthesisUtterance(line); u.lang = 'en-GB'; voice.speak(u); }
    };
    this.timer = setInterval(next, 5500);
    setTimeout(() => { if (this.station === STATIONS.length && i === 0) next(); }, 1200);
  }

  private start(t: Tune, id: string) {
    this.playing = id;
    try { this.ctx ??= new AudioContext(); } catch { return; }
    const ctx = this.ctx;
    void ctx.resume();
    const out = ctx.createGain(); out.gain.value = 0.12; out.connect(ctx.destination); this.out = out;
    let seed = t.seed, step = 0, at = ctx.currentTime + 0.05, deg = 2;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const note = (midi: number, when: number, len: number, wave: OscillatorType, vol: number) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = wave; o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
      g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(vol, when + 0.02); g.gain.exponentialRampToValueAtTime(0.001, when + len);
      o.connect(g); g.connect(out); o.start(when); o.stop(when + len + 0.05);
    };
    const beat = 60 / t.bpm / 2;               // eighth notes
    const quiet = t.wave === 'square' || t.wave === 'sawtooth' ? 0.35 : 1;
    this.timer = setInterval(() => {
      while (at < ctx.currentTime + 0.4) {
        if (step % 8 === 0) note(t.root - 12 + t.bass[(step / 8) % t.bass.length], at, beat * 7, 'sine', 0.8);
        if (step % 2 === 0 || rnd() < 0.45) {
          deg = Math.max(0, Math.min(9, deg + Math.floor(rnd() * 5) - 2));
          note(t.root + t.scale[deg % 5] + 12 * Math.floor(deg / 5), at, beat * (rnd() < 0.3 ? 3 : 1.6), t.wave, 0.7 * quiet);
        }
        at += beat; step++;
      }
    }, 100);
  }
}
