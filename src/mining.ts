import * as THREE from 'three';
import { ORE_LABEL, TREASURES, type Ore, type Underground } from './underground';

const empty = (): Record<Ore, number> => ({ stone: 0, iron: 0, gold: 0, diamond: 0, ruby: 0, emerald: 0, platinum: 0, silver: 0, quartz: 0 });

/** The pickaxe (taken from the chest), the ore you carry, and the upgrades bought with it. */
export const TIERS = [
  { name: 'Wooden', color: 0x9a6b3a, damage: 1, cost: null },
  { name: 'Iron', color: 0xd4d8de, damage: 2, cost: { stone: 8, iron: 3 } },
  { name: 'Golden', color: 0xf2c53d, damage: 3, cost: { iron: 8, gold: 4 } },
  { name: 'Diamond', color: 0x6ff0ff, damage: 10, cost: { gold: 6, diamond: 4 } },
] as const;

export class Mining {
  hasPick = false;
  tier = 0;
  bag = empty();
  /** treasures locked away in the vault (only once the pickaxe is diamond) */
  safe = empty();
  private view = new THREE.Group();
  private head = new THREE.MeshStandardMaterial({ color: TIERS[0].color, metalness: 0.4, roughness: 0.4, emissive: 0x151515 });
  private swing = 0;
  private cool = 0;
  private ray = new THREE.Raycaster();

  constructor(private camera: THREE.PerspectiveCamera, private under: Underground, private onChange: () => void, private say: (m: string) => void) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5530, roughness: 0.8, emissive: 0x1a0f06 });
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.42, 0.035), wood); this.view.add(handle);
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.045, 0.04), this.head); arm.position.set(s * 0.075, 0.19 - 0.015, 0); arm.rotation.z = -s * 0.25; this.view.add(arm);
    }
    this.view.position.set(0.3, -0.27, -0.55); this.view.visible = false;
    camera.add(this.view);
    this.ray.far = 3;
  }

  take() { this.hasPick = true; this.onChange(); }

  get usesSafe() { return this.tier === TIERS.length - 1; }

  /** something dug up (or found): into your pockets, or the safe for treasures once you have the diamond pickaxe */
  collect(ore: Ore) {
    const stored = this.usesSafe && TREASURES.includes(ore);
    (stored ? this.safe : this.bag)[ore]++;
    this.onChange();
    return stored;
  }

  private aim() { this.ray.setFromCamera(new THREE.Vector2(0, 0), this.camera); return this.under.rockAt(this.ray); }

  get aimingAtRock() { return this.hasPick && !!this.aim(); }

  hit() {
    if (!this.hasPick || this.cool > 0) return;
    this.cool = 0.32; this.swing = 0.25;
    const rock = this.aim();
    if (!rock) return;
    if (rock.ore === 'diamond' && this.tier < 1) { this.say('Too hard: you need at least an iron pickaxe'); return; }
    if (!this.under.strike(rock, TIERS[this.tier].damage)) return;
    const stored = this.collect(rock.ore);
    if (rock.ore !== 'stone') this.say(`You found ${rock.ore}!${stored ? ' Sent to the safe in the vault' : ''}`);
  }

  get nextTier() { return TIERS[this.tier + 1] as (typeof TIERS)[number] | undefined; }

  upgrade() {
    if (!this.hasPick) { this.say('Take the pickaxe from the chest first'); return; }
    const next = this.nextTier;
    if (!next) { this.say('Your diamond pickaxe cannot get any better'); return; }
    const cost = Object.entries(next.cost!) as [Ore, number][];
    if (cost.some(([ore, n]) => this.bag[ore] < n)) { this.say(`${next.name} pickaxe needs ${cost.map(([o, n]) => `${n} ${o}`).join(' + ')}`); return; }
    for (const [ore, n] of cost) this.bag[ore] -= n;
    this.tier++;
    this.head.color.set(TIERS[this.tier].color);
    if (this.usesSafe) for (const o of TREASURES) { this.safe[o] += this.bag[o]; this.bag[o] = 0; }   // what you carry goes in too
    this.say(this.usesSafe ? `Upgraded: ${TIERS[this.tier].name} pickaxe. Your ${TREASURES.map(ORE_LABEL).join(', ').toLowerCase()} now go to the safe` : `Upgraded: ${TIERS[this.tier].name} pickaxe`);
    this.onChange();
  }

  update(dt: number, show: boolean) {
    this.cool -= dt;
    this.swing = Math.max(0, this.swing - dt);
    this.view.visible = show && this.hasPick;
    this.view.rotation.set(-Math.sin((this.swing / 0.25) * Math.PI) * 1.1, -0.5, 0.25);
  }
}
