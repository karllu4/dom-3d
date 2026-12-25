import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import type { HouseJ } from './types';
import { makeMaterials } from './materials';
import { Zombie, ZOMBIE_ROUTE } from './zombie';
import { LiveParrot } from './parrotbird';
import { Skeleton } from './skeleton';
import { Dog } from './dog';
import { FACADE_STYLES, PAL_WALL, PAL_DOOR, PAL_GATE, applyFacadeUniforms, clinkerLayers, clinkerPair, CLINKER_DEFAULT, PAL_CLINKER } from './facade';
import type { FacadeStyle, Layer, Swatch } from './facade';
import { buildHouse } from './house';
import type { Home } from './interiors';
import { Loot, Portal, PIECES_NEEDED, type Dimension } from './adventure';
import { MirrorWorld, type MirrorMonster } from './mirror';
import { pointInPoly, pointInRing } from './geometry';
import { Underground, liftPad, ORE_LABEL, HEIGHT as UNDER_HEIGHT, type Lift, type Ore } from './underground';
import { Mining, TIERS } from './mining';
import { Drone } from './drone';
import { buildTower, TOWER } from './tower';
import { usable } from './usable';
import { screenPlane, monitor, tvFeed } from './screens';
import { LoftLadder } from './loftLadder';
import { Player } from './player';
import { Minimap, roomAt, levelForFeet } from './hud';
import { sunPosition, bearingToWorld } from './sun';
import { buildLighting, setLight, setScene, nextScene, SCENE_NAMES, setAtticMount, updateLightPool } from './lighting';
import { buildFurniture } from './furniture';
import { TapeMeasure } from './measure';
import { isTouch, initTouch } from './touch';
import { Belongings } from './stuff/belongings';
import { stock, type Cupboard } from './stuff/items';
import { MINI } from './stuff/miniworld';

const compass = (b: number) => ['N','NE','E','SE','S','SW','W','NW'][Math.round(((b % 360) + 360) % 360 / 45) % 8];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(msg: string, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ---------- loading screen (the markup is in index.html, so it shows before this script has even downloaded)
function progress(frac: number, text: string) {
  const l = document.getElementById('loader'); if (!l) return;
  l.classList.remove('indeterminate');
  const pct = Math.round(Math.min(1, Math.max(0, frac)) * 100);
  $('loader-fill').style.width = `${pct}%`;
  $('loader-pct').textContent = `${pct}%`;
  $('loader-text').textContent = text;
}
/** Let the browser paint between the heavy synchronous build steps (rAF stalls in background tabs, hence the timeout race). */
const nextFrame = () => new Promise<void>((r) => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
const stage = async (frac: number, text: string) => { progress(frac, text); await nextFrame(); };
function hideLoader() {
  const l = document.getElementById('loader'); if (!l) return;
  l.classList.add('done');
  setTimeout(() => l.remove(), 600);
}

async function main() {
  // textures stream in while the house is built: count them for the progress bar
  const tex = { loaded: 0, total: 0 };
  THREE.DefaultLoadingManager.onProgress = (_u, loaded, total) => { tex.loaded = loaded; tex.total = total; };
  await stage(0.02, 'Loading plan data…');
  const res = await fetch('house.json');
  if (!res.ok) throw new Error(`house.json: HTTP ${res.status}`);
  const house: HouseJ = await res.json();
  await stage(0.08, 'Setting up the renderer…');

  // ---------- renderer / scene
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.25 : 1.5));   // AO + MSAA at full retina resolution costs too many frames
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;      // film-like highlight roll-off (photo look, no clipped whites)
  renderer.toneMappingExposure = 0.92;
  $('app').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);

  // ---------- post-processing ("photo" quality, Q toggles): scene -> ambient occlusion -> AgX + sRGB.
  // The scene is rendered into its own MSAA target so the AO uses the real depth (incl. roof-clipped attic walls).
  const quality = { high: !isTouch };   // phones: no ambient occlusion by default (battery / frame rate)
  const sceneRT = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: isTouch ? 0 : 4 });
  sceneRT.depthTexture = new THREE.DepthTexture(innerWidth, innerHeight);
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType }));
  composer.addPass(new TexturePass(sceneRT.texture));
  const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight, { depthTexture: sceneRT.depthTexture });
  gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: 8, distanceFallOff: 1.0, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 8 });
  composer.addPass(gtao);
  composer.addPass(new OutputPass());

  // Plan orientation: plan up = west (-Z), plan left = south (-X). Afternoon sun from the south-west.
  const site = house.site ?? { lat: 53.19, lon: 18.08, planDownBearingDeg: 90 };
  const sunDir = new THREE.Vector3(0, 1, 0);
  const sky = new Sky();
  sky.scale.setScalar(1000);
  const su = sky.material.uniforms;
  su.turbidity.value = 4;
  su.rayleigh.value = 1.4;
  su.mieCoefficient.value = 0.004;
  su.mieDirectionalG.value = 0.8;
  // fair-weather cumulus, static (animating them only cost frame time)
  su.cloudCoverage.value = 0.5;
  su.cloudDensity.value = 0.55;
  su.cloudScale.value = 0.00022;
  su.cloudSpeed.value = 0;
  su.cloudElevation.value = 0.55;
  su.sunPosition.value.copy(sunDir);
  scene.add(sky);

  const center = new THREE.Vector3(7, 3, 6.5);
  // far enough that neighbour houses and trees between the sun and the plot are inside the shadow camera
  const SUN_DIST = 100;
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.position.copy(center).addScaledVector(sunDir, SUN_DIST);
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isTouch ? 2048 : 4096, isTouch ? 2048 : 4096);
  const sc = sun.shadow.camera;
  sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 160;   // shadows are received on and around the plot
  sun.shadow.bias = -0.00016;       // in depth-range units: about 2.5 cm
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 4;            // soft penumbra: sunlight through a hazy, partly cloudy sky
  sun.shadow.blurSamples = 16;
  scene.add(sun, sun.target);
  let sunBase = 1.7;
  const sunState = { month: new Date().getMonth() + 1, hour: 13 };
  let sunElev = 30;                                   // degrees above the horizon (the zombie walks only after dark)
  // ---------- mirror dimension: the same place, a violet sky that the clock does not change
  let dimension: Dimension = 'real';
  let below = false;                                  // the camera is underground
  let nightCam = false;                               // flying the drone after dark: its camera sees in the dark
  const applyDimensionLook = () => {
    const m = dimension === 'mirror' && !below;
    sky.visible = !m;
    scene.background = m ? new THREE.Color(0x1a0a2b) : null;
    fog.density = m ? 0.032 : 0;
    sun.color.set(m ? 0x9a6bff : 0xfff1dc);
    hemi.color.set(m ? 0x8c66d9 : 0xf2f5ff); hemi.groundColor.set(m ? 0x1d4a4a : 0xd9cfbf);
    ambient.color.set(m ? 0x9d7fe0 : 0xfff8f0);
    if (below) {                                      // no sky down there: warm lamp light only
      sky.visible = false; scene.background = new THREE.Color(0x050302);
      sun.intensity = 0; hemi.color.set(0xfff0d8); hemi.groundColor.set(0x8a6a4a); hemi.intensity = 0.55;
      ambient.intensity = 0.3; scene.environmentIntensity = 0.02;
      return;
    }
    if (nightCam && !m) { hemi.color.set(0xbfffd0); hemi.groundColor.set(0x2f5c3a); hemi.intensity = 1.1; ambient.color.set(0xa8ffc0); ambient.intensity = 0.55; }
    if (!m) return;
    sun.intensity = 0.7;
    sun.position.copy(center).addScaledVector(new THREE.Vector3(0.35, 0.75, 0.55).normalize(), SUN_DIST);   // a fixed violet moon
    hemi.intensity = 0.5; ambient.intensity = 0.18; scene.environmentIntensity = 0.02;
  };
  const fog = new THREE.FogExp2(0x1a0a2b, 0);       // always present (density 0 at home), so switching never recompiles shaders
  scene.fog = fog;
  const applySun = () => {
    const sp = sunPosition(site.lat, site.lon, sunState.month, 15, sunState.hour);
    sunElev = sp.elevation;
    sunDir.copy(bearingToWorld(sp.azimuth, Math.max(sp.elevation, -4), site.planDownBearingDeg));
    su.sunPosition.value.copy(sunDir);
    sun.position.copy(center).addScaledVector(sunDir, SUN_DIST);
    const up = THREE.MathUtils.clamp(sp.elevation / 12, 0, 1);       // fade in after sunrise
    sunBase = 1.25 * up;               // softened (hazy Polish sky)
    sun.intensity = sunBase;
    const day = THREE.MathUtils.clamp((sp.elevation + 6) / 18, 0, 1);
    hemi.intensity = 0.04 + 0.35 * day;                 // small fill; most of the daylight comes from the sky env map
    ambient.intensity = 0.02 + 0.08 * day;
    scene.environmentIntensity = 0.01 + 0.12 * day;
    if (!envRT || envSun.angleTo(sunDir) > 0.035) {            // 2°: about every half minute while the clock runs
      if (envTimer) clearTimeout(envTimer);
      envTimer = setTimeout(() => updateEnv(), envRT ? 120 : 0);   // re-filter the sky once the slider settles
    }
    const when = `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][sunState.month - 1]} 15, ${String(Math.floor(sunState.hour)).padStart(2, '0')}:${String(Math.round((sunState.hour % 1) * 60)).padStart(2, '0')}`;
    const where = `sun ${sp.elevation.toFixed(0)}° high, from ${compass(sp.azimuth)}`;
    const lbl = document.getElementById('sun-label');
    if (lbl) lbl.textContent = `${when} · ${where}`;
    document.getElementById('sim-when')!.textContent = when;       // always-visible simulation clock
    document.getElementById('sim-where')!.textContent = where;
    applyDimensionLook();
  };
  /** + / - : move the simulated time half an hour later / earlier (the slider's range is 05:00-23:30) */
  const stepTime = (d: number) => {
    sunState.hour = Math.min(23.5, Math.max(5, sunState.hour + d));
    (document.getElementById('sun-hour') as HTMLInputElement).value = String(sunState.hour);
    applySun();
  };
  // the simulated clock runs by itself: 5 real minutes = 1 hour (Y pauses / resumes, +/- and the slider still jump)
  const SIM_HOURS_PER_SEC = 1 / 300;
  let simRunning = true, simAcc = 0;
  const syncPlay = () => { const b = $('sim-play'); b.textContent = simRunning ? '⏸' : '▶'; b.title = simRunning ? 'Time runs: 5 real minutes = 1 hour. Click or press Y to pause' : 'Time paused. Click or press Y to resume (5 real minutes = 1 hour)'; };
  const toggleSimClock = () => { simRunning = !simRunning; syncPlay(); showToast(simRunning ? 'Time runs: 5 real minutes = 1 hour' : 'Time paused', 2000); };
  $('sim-play').onclick = toggleSimClock;
  addEventListener('keydown', (e) => { if (e.code === 'KeyY' && !e.repeat) toggleSimClock(); });
  let lastWall = performance.now();
  const tickSimClock = () => {
    const now = performance.now(), real = Math.min((now - lastWall) / 1000, 10);   // real seconds since the last frame (a hidden tab does not skip the day)
    lastWall = now;
    if (!simRunning) return;
    sunState.hour += real * SIM_HOURS_PER_SEC;
    if (sunState.hour > 23.5) sunState.hour = 5;                         // next morning (the slider covers 05:00-23:30)
    simAcc += real;
    if (simAcc >= 3) { simAcc = 0; (document.getElementById('sun-hour') as HTMLInputElement).value = String(sunState.hour); applySun(); }   // sun / sky refresh every 3 s (0.6 min of sim time)
  };
  syncPlay();
  $('sim-later').onclick = () => stepTime(0.5);
  $('sim-earlier').onclick = () => stepTime(-0.5);
  // Sunlight does not bounce in a rasterizer, so interiors get a soft, nearly neutral fill:
  // hemisphere (sky above, warm floor bounce below) + a little ambient for down-facing ceilings.
  const hemi = new THREE.HemisphereLight(0xf2f5ff, 0xd9cfbf, 1.25);
  const ambient = new THREE.AmbientLight(0xfff8f0, 0.55);
  scene.add(hemi, ambient);
  // image-based light: the same sky (without the sun disc) pre-filtered into an environment map, so every surface
  // gets sky-coloured fill and soft reflections instead of a flat ambient term
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky(); envSky.scale.setScalar(1000); envScene.add(envSky);
  let envRT: THREE.WebGLRenderTarget | null = null, envTimer: ReturnType<typeof setTimeout> | null = null;
  const envSun = new THREE.Vector3();
  const updateEnv = () => {
    const eu = envSky.material.uniforms;
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG', 'cloudCoverage', 'cloudDensity', 'cloudScale', 'cloudSpeed', 'cloudElevation', 'time']) eu[k].value = su[k].value;
    eu.sunPosition.value.copy(sunDir); eu.showSunDisc.value = 0;
    envSun.copy(sunDir);
    envRT?.dispose();
    envRT = pmrem.fromScene(envScene, 0, 0.1, 2000);
    scene.environment = envRT.texture;
  };
  applySun();
  (document.getElementById('sun-month') as HTMLInputElement).value = String(sunState.month);
  (document.getElementById('sun-hour') as HTMLInputElement).value = String(sunState.hour);
  document.getElementById('sun-month')!.addEventListener('input', (e) => { sunState.month = +(e.target as HTMLInputElement).value; applySun(); });
  document.getElementById('sun-hour')!.addEventListener('input', (e) => { sunState.hour = +(e.target as HTMLInputElement).value; applySun(); });
  scene.add(camera);

  // ---------- house
  await stage(0.16, 'Building walls, floors and roof…');
  const mats = makeMaterials();
  const hs = buildHouse(house, mats);
  scene.add(hs.root);
  await stage(0.46, 'Furnishing the rooms…');
  const ownStorage: { name: string; ring: [number, number][]; floorZ: number }[] = [];
  const furnitureGroups = buildFurniture(house, hs.world, ownStorage);
  for (const [lv, grp] of Object.entries(furnitureGroups)) hs.levels[lv].add(grp);
  const furniture = { get visible() { return furnitureGroups.parter.visible; }, set visible(v: boolean) { for (const grp of Object.values(furnitureGroups)) grp.visible = v; } };

  await stage(0.58, 'Placing the player…');
  // ---------- player & overview
  const player = new Player(camera, renderer.domElement, hs.world);
  player.teleport(house.spawn.x, house.spawn.y, house.outside.groundZ, house.spawn.yawDeg);
  // ---------- zombies: a new one every minute, each needs 5 hits of light, then turns into a crimson quail and flies away
  const realCreatures = new THREE.Group();
  scene.add(realCreatures);
  const zombies: Zombie[] = [];
  let spawnT = 0, kills = 0, spawned = 0;
  const MAX_ZOMBIES = 8;
  const spawnZombie = () => {
    const z = new Zombie(house.outside.groundZ, ZOMBIE_ROUTE, hs.world, spawned++ % ZOMBIE_ROUTE.length);
    zombies.push(z); realCreatures.add(z.group);
  };
  const skeletons: Skeleton[] = [];
  let skSpawned = 0;
  const spawnSkeletons = () => { const n = 1 + Math.floor(Math.random() * 2); for (let i = 0; i < n && skeletons.length < 6; i++) { const k = new Skeleton(house.outside.groundZ, hs.world, skSpawned++ * 3 + 2); skeletons.push(k); realCreatures.add(k.group); } };
  const spawnBoss = () => { if (zombies.some((z) => z.isBoss) || zombies.length >= MAX_ZOMBIES) return false; const z = new Zombie(house.outside.groundZ, ZOMBIE_ROUTE, hs.world, spawned++ % ZOMBIE_ROUTE.length).makeBoss(); zombies.push(z); realCreatures.add(z.group); return true; };
  let bossRose = false;
  const spawnWave = () => { const n = 1 + Math.floor(Math.random() * 3); let made = 0; for (let i = 0; i < n && zombies.length < MAX_ZOMBIES; i++, made++) spawnZombie(); spawnSkeletons(); bossRose = Math.random() < 0.3 && spawnBoss(); return made; };
  spawnWave();

  // ---------- live macaw: E next to its cage opens / closes it; open = it hunts zombies outside, closed = it flies back in
  const staticMacaw: THREE.Object3D[] = [];
  scene.traverse((o) => { if (o.name === 'macaw') staticMacaw.push(o); });
  const parrotHome = new THREE.Vector3(8.29, 4.865, 3.717);
  if (staticMacaw[0]) staticMacaw[0].getWorldPosition(parrotHome);
  staticMacaw.forEach((o) => { o.visible = false; });
  const parrot = new LiveParrot(parrotHome, house.levels[0].footprint, house.outside.groundZ, (m) => toast(m));
  realCreatures.add(parrot.group);
  // ---------- Jack Russell terrier: stays with you outside and hunts the skeletons that rise with the zombies
  const dog = new Dog(house.outside.groundZ, hs.world, house.levels[0].footprint, (m) => toast(m));
  realCreatures.add(dog.group);
  // food: a bowl of apples on the kitchen counter; E eats one (+1 life up to 3), they grow back after 30 s
  const apples = new THREE.Group(); apples.name = 'apples';
  {
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.1, 0.07, 20), new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.5 }));
    bowl.position.y = 0.035; apples.add(bowl);
    const red = new THREE.MeshStandardMaterial({ color: 0xc0261f, roughness: 0.45 }), green = new THREE.MeshStandardMaterial({ color: 0x7fb33a, roughness: 0.45 });
    [[0.0, 0.0, red], [0.1, 0.05, green], [-0.08, 0.07, red], [0.03, -0.1, green]].forEach(([x, z, m], i) => {
      const a = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), m as THREE.Material); a.position.set(x as number, 0.1 + (i === 0 ? 0.05 : 0), z as number); a.castShadow = true; apples.add(a);
    });
    apples.position.set(2.4, 0.9, 8.86); scene.add(apples);
  }
  let appleCd = 0;
  const food = {
    open: false, center: [2.4, 8.86] as [number, number], floorZ: 0, label: 'Apples (+1 life)',
    toggle() {
      if (appleCd > 0) { toast('The bowl is empty – the apples grow back soon'); return; }
      if (lives >= 3) { toast('You are at full health (3 lives)'); return; }
      lives++; renderLives(); appleCd = 30; apples.visible = false; toast(`You eat an apple: ${lives} lives`);
    },
    update(dt: number) { if (appleCd > 0) { appleCd -= dt; if (appleCd <= 0) apples.visible = true; } },
  };
  hs.doors.push(food);
  const cageDoor = {
    open: false, center: [8.35, 3.45] as [number, number], floorZ: 3.34, label: 'Macaw cage',
    toggle() { this.open = !this.open; if (this.open) { parrot.release(); toast('Cage open: the macaw hunts zombies outside'); } else { parrot.recall(); toast('Cage closed: the macaw flies back'); } },
    update() { /* nothing to animate */ },
  };
  hs.doors.push(cageDoor);

  // ---------- neighbour houses (locked, a boss key opens one), portal pieces, the portal and the mirror world
  const homes = (hs.root.getObjectByName('surroundings')?.userData.homes ?? []) as Home[];
  let keys = 0, pieces = 0, homePieces = 2;            // two of the four pieces wait in the first two houses you unlock
  let miningRef: Mining | null = null;
  const renderInventory = () => {
    $('inventory').innerHTML = `<span title="Bosses drop them">Keys: ${keys}</span><span>Portal pieces: ${pieces}/${PIECES_NEEDED}${pieces >= PIECES_NEEDED ? ' · <kbd>J</kbd> portal' : ''}</span>`;
    const m = miningRef;
    const list = (r: Record<string, number>) => (Object.keys(r) as Ore[]).filter((o) => r[o]).map((o) => `${ORE_LABEL(o)} ${r[o]}`).join(' · ');
    if (m?.hasPick) $('inventory').innerHTML += `<span>${TIERS[m.tier].name} pickaxe</span><span>${list(m.bag) || 'Pockets empty'}</span>`;
    else if (m && list(m.bag)) $('inventory').innerHTML += `<span>${list(m.bag)}</span>`;
    if (m?.usesSafe) $('inventory').innerHTML += `<span>In the safe: ${list(m.safe) || 'nothing yet'}</span>`;
  };
  renderInventory();
  const loot = new Loot(scene, (kind) => {
    if (kind === 'key') { keys++; toast('You picked up a key: it opens one locked neighbour house (E at its door)', 4000); }
    else { pieces++; toast(pieces >= PIECES_NEEDED ? 'The portal is complete! Press J to open it in front of you' : `Portal piece ${pieces} of ${PIECES_NEEDED}`, 4000); }
    renderInventory();
  });
  for (const h of homes) {
    h.useKey = () => { if (keys < 1) return false; keys--; renderInventory(); return true; };
    h.onMessage = (m) => toast(m, 3500);
    h.onUnlock = () => {
      const piece = homePieces > 0;
      if (piece) { homePieces--; loot.drop('piece', h.loot, 'real'); }
      toast(piece ? 'Unlocked! Something glows inside…' : 'Unlocked!', 3500);
    };
    hs.doors.push(h);
  }
  const indoors = (x: number, y: number) => (Math.abs(x - TOWER.x) < TOWER.half && Math.abs(y - TOWER.y) < TOWER.half) || pointInPoly(x, y, house.levels[0].footprint) || homes.some((h) => h.contains(x, y));
  {   // one piece somewhere in your own house, one lying out on the plot
    const rooms = house.levels.flatMap((l) => l.rooms.flatMap((r) => r.labels.map((label) => ({ label, z: r.floorZ }))));
    const r = rooms[Math.floor(Math.random() * rooms.length)];
    loot.drop('piece', new THREE.Vector3(r.label.at[0], r.z, r.label.at[1]), 'real');
    const plot = house.surroundings?.plot, gz = house.outside.groundZ;
    let spot = new THREE.Vector3(-4, gz, 6);
    for (let i = 0; i < 200; i++) {
      const x = -7 + Math.random() * 26, y = -10 + Math.random() * 30;
      const p = { x, y };
      hs.world.resolve(p, 0.6, gz, 1.8);
      if (indoors(x, y) || Math.hypot(p.x - x, p.y - y) > 0.01 || (plot && !pointInRing(x, y, plot)) || hs.world.groundAt(x, y, gz + 0.05) > gz + 0.05) continue;
      spot = new THREE.Vector3(x, gz, y); break;
    }
    loot.drop('piece', spot, 'real');
  }
  const portal = new Portal(scene);
  const mirror = new MirrorWorld(house.outside.groundZ, hs.world, indoors, (m) => toast(m, 3500));
  scene.add(mirror.group);
  // the interiors of the neighbour houses share three lamps, moved to whichever house you are in or next to
  const homeLamps = [0, 1, 2, 3, 4, 5].map(() => { const l = new THREE.PointLight(0xffdfae, 0, 9, 1.4); scene.add(l); return l; });
  /** where your body's eyes are: the camera, except while you are flying the drone */
  const eye = new THREE.Vector3();
  const setDimension = (d: Dimension) => {
    dimension = d;
    realCreatures.visible = d === 'real';
    mirror.group.visible = d === 'mirror';
    if (d === 'mirror') mirror.enter(eye);
    applySun();
  };
  const placePortal = () => {
    if (player.world !== hs.world) { toast('The portal will not open underground'); return; }
    if (pieces < PIECES_NEEDED) { toast(`The portal needs ${PIECES_NEEDED - pieces} more piece${PIECES_NEEDED - pieces > 1 ? 's' : ''}`); return; }
    const d = new THREE.Vector3(); camera.getWorldDirection(d); d.y = 0; d.normalize();
    const x = player.pos.x + d.x * 1.7, y = player.pos.y + d.z * 1.7, feet = player.feet;
    const g = hs.world.groundAt(x, y, feet + 0.1), p = { x, y };
    hs.world.resolve(p, 0.45, g, 1.8);
    if (!(Math.abs(g - feet) < 0.5) || Math.hypot(p.x - x, p.y - y) > 0.05 || hs.world.headBlocked(x, y, g, 1.9) || !hs.world.lineClear(player.pos.x, player.pos.y, x, y, feet, 1.8)) {
      toast('No room for the portal there'); return;
    }
    portal.place(x, y, g, Math.atan2(-d.x, -d.z));
    toast('The portal opens. Walk into it', 3000);
  };

  // ---------- the tower, the underground level under the plot, the pickaxe and the camera drone
  const gz = house.outside.groundZ;
  const tower = buildTower(hs.root, hs.world, gz);
  hs.doors.push(tower.door);
  const inTower = () => Math.abs(player.pos.x - TOWER.x) < TOWER.half && Math.abs(player.pos.y - TOWER.y) < TOWER.half;
  /** where the lift comes up in your own garage: the first free spot near its corner */
  const garageLift = ((): [number, number] => {
    for (let r = 0; r < 3; r += 0.2) for (let a = 0; a < 6.3; a += 0.4) {
      const x = 12.6 + Math.cos(a) * r, y = 7.8 + Math.sin(a) * r, p = { x, y };
      hs.world.resolve(p, 0.55, -0.15, 1.8);
      if (Math.hypot(p.x - x, p.y - y) < 0.01 && Math.abs(hs.world.groundAt(x, y, -0.05) + 0.15) < 0.1) return [x, y];
    }
    return [12.6, 7.8];
  })();
  const lifts: (Lift & { floor: number; home?: Home })[] = [
    { at: [TOWER.x, TOWER.y], name: 'Tower', floor: gz },
    { at: garageLift, name: 'Your garage', floor: -0.15 },
    ...homes.map((h) => ({ at: h.lift, name: `Neighbour ${h.id}`, floor: h.floorZ, home: h })),
  ];
  const under = new Underground(gz, lifts);
  under.group.visible = false;
  scene.add(under.group);
  const goTo = (down: boolean, x: number, y: number, floor: number) => {
    player.world = down ? under.world : hs.world;
    player.setFly(false); navMode = false;
    player.teleport(x, y, floor);
  };
  for (const l of lifts) {
    const [x, y] = l.at;
    if (l.name !== 'Tower') { const pad = liftPad(x, l.floor + 0.05, y); (l.home ? l.home.group : hs.levels.parter).add(pad); }
    // inside a neighbour house only: nothing works through the wall from outside
    hs.doors.push(usable(l.at, l.floor, () => 'take the lift down', () => { goTo(true, x, y, under.floorY); toast('Underground', 1500); }, undefined, () => (l.home ? l.home.contains(player.pos.x, player.pos.y) : l.name !== 'Tower' || inTower())));
    const locked = () => !!l.home?.locked;
    hs.doors.push(usable(l.at, under.floorY, () => `lift up · ${l.name}${locked() ? ' (locked – needs a boss key)' : ''}`, () => {
      if (locked()) {
        if (!l.home!.useKey()) { toast('Locked. Bosses carry the keys: defeat one with your light', 3500); return; }
        l.home!.unlock();
      }
      goTo(false, x, y, l.floor + 0.05);
    }));
  }

  const mining: Mining = new Mining(camera, under, () => { showHaul(); renderInventory(); }, (m) => toast(m, 2500));
  miningRef = mining;
  const showHaul = () => under.showHaul(mining.bag.gold + mining.safe.gold, mining.bag.diamond + mining.safe.diamond, mining.safe);
  showHaul();
  // the safe stands against the back (west) wall of the vault
  hs.doors.push(usable([-16.6, 6], under.floorY, () => 'open the safe', () => stuff.openSafe((open) => { under.safeOpen = open; }, (there) => { under.backpack.visible = there; })));

  // chests (one holds the pickaxe), the workbench, and treasure chests with a little head start on the upgrades
  const chest = (x: number, y: number, ry: number, prompt: () => string, open: () => void) => {
    const g = new THREE.Group(); g.position.set(x, under.floorY, y); g.rotation.y = ry; under.group.add(g);
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b3f1f, roughness: 0.6, emissive: 0x1a0c04 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd9ad3c, metalness: 0.8, roughness: 0.3, emissive: 0x4a3608 });
    const part = (w: number, h: number, d: number, m: THREE.Material, px: number, py: number, pz: number, p: THREE.Object3D = g) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(px, py, pz); p.add(o); };
    part(0.9, 0.45, 0.55, wood, 0, 0.225, 0); part(0.92, 0.06, 0.57, brass, 0, 0.45, 0);
    const lid = new THREE.Group(); lid.position.set(0, 0.48, -0.275); g.add(lid);
    part(0.9, 0.18, 0.55, wood, 0, 0.09, 0.275, lid); part(0.12, 0.2, 0.57, brass, 0, 0.09, 0.275, lid); part(0.12, 0.14, 0.03, brass, 0, 0.02, 0.565, lid);
    under.world.solids.push({ ring: [[x - 0.4, y - 0.4], [x + 0.4, y - 0.4], [x + 0.4, y + 0.4], [x - 0.4, y + 0.4]], bbox: [x - 0.4, y - 0.4, x + 0.4, y + 0.4], z0: under.floorY, z1: under.floorY + 0.66 });
    let lift = 0;
    const u = usable([x, y], under.floorY, prompt, () => { u.open = true; open(); }, (dt) => { lift += ((u.open ? 1 : 0) - lift) * Math.min(1, dt * 5); lid.rotation.x = -lift * 1.8; });
    hs.doors.push(u);
  };
  chest(17.3, 3.5, -Math.PI / 2, () => (mining.hasPick ? 'empty chest' : 'open the chest'), () => {
    if (mining.hasPick) return;
    mining.take(); toast('You take the wooden pickaxe. Click on rock in the mine to dig', 4000);
  });
  for (const [x, y] of [[-14, 0.8], [-12.6, 0.8], [-11.2, 0.8]] as const) {
    let taken = false;
    chest(x, y, 0, () => (taken ? 'empty chest' : 'open the treasure chest'), () => {
      if (taken) return;
      taken = true;
      toast(mining.collect('gold') ? 'A bar of gold, straight into the safe' : 'A bar of gold', 2500);
    });
  }
  { // workbench with an anvil
    const x = 17.3, y = 10, iron = new THREE.MeshStandardMaterial({ color: 0x3c4046, metalness: 0.7, roughness: 0.35 });
    under.box(0.8, 0.8, 1.6, new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.7 }), x, y, 0, true);
    under.box(0.3, 0.12, 0.3, iron, x, y, 0.8); under.box(0.28, 0.14, 0.62, iron, x, y, 0.92);
    hs.doors.push(usable([x, y], under.floorY, () => { const n = mining.nextTier; return n ? `upgrade pickaxe to ${n.name} (${Object.entries(n.cost!).map(([o, c]) => `${c} ${o}`).join(' + ')})` : 'your pickaxe is fully upgraded'; }, () => mining.upgrade()));
  }

  // ---------- cupboards and what is in them, the wand and the mini-world
  const stuff: Belongings = new Belongings({
    scene, camera, player, house: hs.world, groundZ: gz,
    say: (m, ms) => toast(m, ms),
    release: () => { player.controls.unlock(); if (isTouch) player.touch.active = false; },
    grab: () => { if (isTouch) player.touch.active = true; else player.controls.lock(); },
    heal: () => { if (lives >= 3) return false; lives++; renderLives(); return true; },
    strike: (range, damage, bolt) => strike(range, damage, bolt),
    flyDrone: () => { walkIn(); pilot(); },
    droneClips: () => drone.finished,
    when: () => $('sim-when').textContent ?? '',
    wandBlocked: () => (player.world !== hs.world ? 'The wand does not work underground' : dimension === 'mirror' ? 'The wand does not work in the mirror world' : null),
    isOpenGround: (x, y) => !indoors(x, y) && (!house.surroundings?.plot || pointInRing(x, y, house.surroundings.plot)) && hs.world.groundAt(x, y, gz + 0.05) <= gz + 0.05,
  });
  {
    const own: Cupboard[] = ownStorage.map((c) => ({ ...c, items: [], active: () => furniture.visible }));
    const theirs: Cupboard[] = homes.flatMap((h) => h.cupboards.map((c) => ({ ...c, floorZ: h.floorZ, items: [], active: () => h.active && h.contains(player.pos.x, player.pos.y) })));
    stock(own, theirs);
    for (const c of [...own, ...theirs]) hs.doors.push(stuff.usable(c));
  }

  // ---------- drone: flown from any computer, footage on every TV
  const drone = new Drone(tower.dock, hs.world, gz, (x, y) => (pointInPoly(x, y, house.levels[0].footprint) ? Math.max(3, baseRoofH(x, y) + 0.4) : -Infinity));
  scene.add(drone.group);
  const pilot = () => {
    if (dimension === 'mirror') { toast('No signal from the mirror world'); return; }
    if (isTouch) { toast('Flying the drone needs a keyboard'); return; }
    drone.start(camera);
    toast('Drone: W A S D · Space up · left Shift down · mouse look · R record · H return to tower · E exit', 6000);
  };
  const computer = (at: [number, number], floor: number, active?: () => boolean) => hs.doors.push(usable(at, floor, () => 'use computer', () => stuff.computer(), undefined, active));
  const tvSet = (at: [number, number], floor: number, active?: () => boolean) => hs.doors.push(usable(at, floor, () => `watch TV · on now: ${stuff.tv.now}`, () => stuff.tv.menu(stuff.overlay), undefined, active));
  for (const y of [11.5, 14, 17]) computer([-5.5, y], under.floorY);
  for (const x of [2, 6, 10]) { under.tv(x, -5.88, 1.75, 0, 3.2); tvSet([x, -5.2], under.floorY); }
  under.tv(6, 21.88, 1.9, Math.PI, 3.6); tvSet([6, 21], under.floorY);
  for (const at of under.tvs) tvSet(at, under.floorY);
  for (const h of homes) { const inside = () => h.contains(player.pos.x, player.pos.y); computer(h.computer, h.floorZ, inside); tvSet(h.tv, h.floorZ, inside); }
  drone.onSaved = () => stuff.tv.play('Drone recordings', drone.finished.length - 1);
  // your own TVs and monitor show the same feeds
  hs.root.updateMatrixWorld(true);
  const ownScreens: THREE.Mesh[] = [];
  hs.root.traverse((o) => { if (o.userData.tv || o.userData.computer) ownScreens.push(o as THREE.Mesh); });
  for (const o of ownScreens) {
    const isTv = !!o.userData.tv, local = new THREE.Vector3(...((o.userData.tv ?? o.userData.computer) as [number, number, number]));
    const box = new THREE.Box3().setFromObject(o), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    const out = local.applyQuaternion(o.parent!.getWorldQuaternion(new THREE.Quaternion())).normalize();
    const w = Math.max(size.x, size.z) * 0.94, s = screenPlane(w, size.y * 0.9, isTv ? tvFeed.material : monitor.material);
    s.position.copy(mid).addScaledVector(out, Math.min(size.x, size.z) / 2 + 0.004); s.rotation.y = Math.atan2(out.x, out.z);
    hs.root.attach(s);
    const floor = mid.y > 2.8 ? 3.34 : 0, at: [number, number] = [mid.x + out.x * 0.6, mid.z + out.z * 0.6];
    if (isTv) tvSet(at, floor); else computer(at, floor);
  }
  // flying: the keys belong to the drone, nothing else
  addEventListener('keydown', (e) => {
    if (!drone.piloting || e.code === 'Escape' || e.code === 'KeyM' || e.code === 'Tab') return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.code === 'KeyE') { if (!e.repeat) drone.stop(camera); return; }
    if (e.code === 'KeyR') { if (!e.repeat) { drone.setRecording(!drone.recording, $('sim-when').textContent ?? ''); toast(drone.recording ? '● Recording' : 'Recording saved: watch it on any TV', 2500); } return; }
    if (e.code === 'KeyH') { drone.home(); return; }
    drone.press(e.code);
  }, true);
  const zombiesInView = () => {
    camera.updateMatrixWorld();
    const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    return zombies.filter((z) => z.risen && z.group.position.distanceTo(camera.position) < 45 && f.containsPoint(z.group.position.clone().add(new THREE.Vector3(0, 1, 0)))).length;
  };

  // ---------- pull-out map of the underground (Tab, or the handle at the screen edge)
  let umapOpen = false, umapT = 0;
  const drawUmap = () => {
    umapT = 0;
    const at = drone.piloting ? { x: drone.group.position.x, y: drone.group.position.z } : player.pos;
    under.fullMap($('umap-canvas') as HTMLCanvasElement, { x: at.x, y: at.y, angle: player.yaw() }, (name) => !!lifts.find((l) => l.name === name)?.home?.locked);
  };
  const toggleUmap = () => { umapOpen = !umapOpen; $('umap').classList.toggle('open', umapOpen); if (umapOpen) drawUmap(); };
  $('umap-tab').onclick = toggleUmap;
  addEventListener('keydown', (e) => {
    if (e.code !== 'Tab' || !menu.classList.contains('hidden')) return;      // in the menu Tab still moves between buttons
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) toggleUmap();
  }, true);

  // hotbar, bag and the mini-world's own rules (capture phase: they come before the walking keys)
  addEventListener('keydown', (e) => {
    if (drone.piloting || overview || !menu.classList.contains('hidden')) return;
    const swallow = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { swallow(); if (!e.repeat) stuff.openBag(); return; }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') { stuff.cycleBlock(e.code === 'BracketLeft' ? -1 : 1); return; }
    if (e.code === 'KeyR' && stuff.held === 'camera') { swallow(); if (!e.repeat) stuff.toggleFilm(); return; }
    const n = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (n && !navMode && !tape.active) {
      swallow();
      if (+n <= 5) stuff.setHeld((['light', 'weapon', 'wand', 'camera', 'blocks'] as const)[+n - 1]);
      else stuff.cycleBlock(+n <= 7 ? -1 : 1);
      return;
    }
    if (!stuff.inMini) return;
    if (e.code === 'KeyF') { swallow(); if (!e.repeat) { player.setFly(!player.fly); toast(player.fly ? 'Flying: Space up · left Shift down' : 'Flight off'); } }
    else if (['KeyN', 'KeyH', 'KeyO', 'KeyP', 'KeyR', 'KeyU', 'KeyI', 'KeyV', 'KeyG', 'KeyJ', 'KeyK', 'KeyL'].includes(e.code)) swallow();
  }, true);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.target.set(7, 2, 6.5);
  orbit.enabled = false;
  orbit.maxPolarAngle = Math.PI * 0.49;
  let overview = false;
  let saved: { pos: THREE.Vector3; quat: THREE.Quaternion } | null = null;

  // ---------- UI
  const minimap = new Minimap($('hud'));
  const menu = $('menu');
  // on phones there is no pointer lock: walking starts with the menu closing, and the Menu button reopens it
  const walkIn = () => {
    if (!isTouch) { player.controls.lock(); return; }
    menu.classList.add('hidden'); player.touch.active = true;
    try { void document.documentElement.requestFullscreen?.(); } catch { /* iOS Safari has none */ }
  };
  new MutationObserver(() => document.body.classList.toggle('menu-open', !menu.classList.contains('hidden'))).observe(menu, { attributes: true, attributeFilter: ['class'] });
  document.body.classList.add('menu-open');
  const roomList = $('rooms');
  for (const lv of house.levels) {
    const h = document.createElement('h3');
    h.textContent = lv.name;
    roomList.appendChild(h);
    const wrap = document.createElement('div');
    wrap.className = 'room-buttons';
    for (const r of lv.rooms) for (const l of r.labels) {
      const b = document.createElement('button');
      b.innerHTML = `<b>${l.id}</b> ${l.name} <span>${l.area.toFixed(2)} m²</span>`;
      b.onclick = () => {
        if (overview) toggleOverview();
        player.world = hs.world;
        player.teleport(l.at[0], l.at[1], r.floorZ + 0.05);
        walkIn();
      };
      wrap.appendChild(b);
    }
    roomList.appendChild(wrap);
  }
  const state = { plan: false, roof: true, upper: true };
  // attic ceiling layer: 0 = off (as built today), 1 = insulation only, 2 = finished plasterboard
  let finishMode = 0;
  const baseRoofH = hs.world.roofH;
  const setFinish = (m: number, quiet = false) => {
    finishMode = m;
    if (hs.finish) {
      hs.finish.wool.visible = m === 1; // finished: wool is behind the boards
      hs.finish.board.visible = m === 2;
      const tb = hs.roof.getObjectByName('timbers'); if (tb) tb.visible = m !== 2; // rafters are behind the boards
      setAtticMount(m);
      const drop = hs.finish.drop;
      hs.world.roofH = m >= 1 ? (x: number, y: number) => baseRoofH(x, y) - drop : baseRoofH; // headroom under the lining
    }
    const b = $('t-finish');
    b.innerHTML = `Attic ceiling: ${['off', 'insulation', 'finished'][m]} <kbd>I</kbd>`;
    b.classList.toggle('on', m > 0);
    if (!quiet) showToast(['Attic ceiling layer off (current state)', 'Attic: 15 cm wool between rafters + 15 cm under, 30 cm on the ceiling', 'Attic: double plasterboard, flat ceiling 2.80 m (2/8: rising towards the door, 30 cm wool)'][m], 3000);
  };
  const setPlan = (v: boolean) => {
    state.plan = v;
    const lv = levelForFeet(house, player.feet).id;
    for (const [id, m] of Object.entries(hs.overlays)) m.visible = v && (overview || id === lv);
  };
  const setRoof = (v: boolean) => { state.roof = v; hs.roof.visible = v; };
  const setUpper = (v: boolean) => {
    state.upper = v;
    hs.levels['poddasze'].visible = v;
    const c = hs.levels['parter'].getObjectByName('ceilings'); if (c) c.visible = v;   // look into the ground floor from above
  };
  // ---------- room lighting: L = room you stand in, double L = whole floor
  await stage(0.62, 'Installing the lighting…');
  const roomLights = buildLighting(house, hs.levels);
  if (hs.finish) setFinish(2, true); else setAtticMount(0);   // attic starts with the insulation + plasterboard ceiling (I cycles: off / insulation / finished)
  const toast = showToast;
  // ---------- tape measure: T on/off, click = point, Z undo, X clear, N vertex snap
  const tape = new TapeMeasure(scene, camera, hs.root, $('hud'));
  let snap = true;
  const tapeStatus = () => {
    $('measure-status').textContent = tape.active ? `Measure · click 2 points · 0 floor · 1-4 nearest…4th nearest wall · snap ${snap ? 'on' : 'off'} (N) · Z undo · X clear · T exit` : '';
    $('measure-status').classList.toggle('hidden', !tape.active);
  };
  const toggleTape = () => { tape.toggle(); $('t-measure').classList.toggle('on', tape.active); tapeStatus(); };
  document.addEventListener('mousedown', (e) => {
    if (e.button === 0 && tape.active && player.controls.isLocked && !overview && !drone.piloting) {
      const d = tape.click();
      if (d !== null) toast(`Distance: ${(d * 100).toFixed(1)} cm`);
    }
  });
  // ---------- zombie: light beam (left click) and getting caught (red screen, wake up in bed)
  const hurt = $('hurt');
  let hurtT = 0, shotCd = 0, beamT = 0;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.14, 1, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
  beam.visible = false; beam.frustumCulled = false; scene.add(beam);
  const flash = new THREE.PointLight(0xfff2c0, 0, 12, 1.5); scene.add(flash);
  /** the light (one point of damage, 15 m) or a weapon from a cupboard */
  const strike = (range: number, damage: number, showBeam: boolean) => {
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    const origin = camera.position.clone();
    let target: Zombie | MirrorMonster | null = null, td = Infinity;
    for (const z of dimension === 'real' ? zombies : mirror.monsters) if (z.hit(origin, dir, range, 0.12)) { const d = origin.distanceTo(z.group.position); if (d < td) { td = d; target = z; } }
    if (!target && !showBeam && dimension === 'real') {              // a blade also knocks skeletons to pieces
      const k = skeletons.find((k) => {
        const to = k.group.position.clone().add(new THREE.Vector3(0, 1.1, 0)).sub(origin), d = to.length();
        return k.risen && d < range && to.normalize().angleTo(dir) < 0.12 + 0.5 / d;
      });
      if (k) { let left = k.hp; for (let i = 0; i < damage && left > 0; i++) left = k.bite(origin); toast(left ? 'Clack! The skeleton staggers' : 'The skeleton falls into a pile of bones'); }
    }
    if (target) {
      let left = target.hurt();
      for (let i = 1; i < damage && left > 0; i++) left = target.hurt();
      if (left > 0) toast(target.isBoss ? `Boss hit! ${left} left` : `Hit! ${left} more hit${left > 1 ? 's' : ''} to go`);
      else {
        kills++;
        if (target.isBoss) {
          const at = target.group.position.clone(); at.y = Math.max(at.y, house.outside.groundZ);
          loot.drop('key', at, dimension);
          toast(`The BOSS is defeated and drops a key! (${kills})`, 4000);
        } else toast(dimension === 'real' ? `The zombie turns into a crimson quail and flies away! (${kills})` : `It bursts apart! (${kills})`);
      }
    }
    if (!showBeam) return;
    beamT = 0.14;
    const len = target ? td : Math.min(9, range);
    const right = new THREE.Vector3().crossVectors(dir, camera.up).normalize();
    const start = origin.clone().addScaledVector(dir, 0.4).addScaledVector(right, 0.18).add(new THREE.Vector3(0, -0.15, 0));
    beam.position.copy(start).addScaledVector(dir, len / 2);
    beam.scale.set(1, len, 1);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    beam.visible = true;
    flash.position.copy(origin).addScaledVector(dir, 1.2); flash.intensity = 40;
  };
  const shoot = () => { if (shotCd > 0) return; shotCd = 0.45; strike(15, 1, true); };
  document.addEventListener('mousedown', (e) => {
    if (tape.active || navMode || !player.controls.isLocked || overview || drone.piloting) return;   // no beam while navigating / flying
    if (stuff.click(e.button) || e.button !== 0) return;          // something in your hand, or a pet
    if (player.world !== hs.world) mining.hit(); else shoot();   // underground the click swings the pickaxe
  });
  document.addEventListener('contextmenu', (e) => { if (player.controls.isLocked) e.preventDefault(); });
  // lives: 3, a hit takes one and gives you 1 s to run; apples in the kitchen give one back (never above 3)
  let lives = 3, invuln = 0;
  const livesEl = $('lives');
  const renderLives = () => { livesEl.innerHTML = [0, 1, 2].map((i) => `<span class="${i < lives ? '' : 'off'}">\u2665</span>`).join(''); };
  renderLives();
  const loseLife = (attacker: { repel: (from: THREE.Vector3) => void }) => {
    drone.stop(camera);
    attacker.repel(eye);
    lives--; invuln = 1.0; hurtT = 0.6; hurt.style.opacity = '0.6';
    renderLives();
    if (lives <= 0) { lives = 3; renderLives(); caughtByZombie(); toast('Out of lives… you wake up in bed with full health'); }
    else toast(`Hit! ${lives} li${lives === 1 ? 'fe' : 'ves'} left – run!`);
  };
  const caughtByZombie = () => {
    drone.stop(camera);
    player.world = hs.world;
    if (dimension === 'mirror') setDimension('real');
    hurtT = 1.2; hurt.style.opacity = '0.85';
    player.crouch = false;
    player.teleport(2.3, 3.6, 3.34, 180);          // wake up at the foot of the bed
    for (const z of zombies) if (z.alive && z.hunting) z.reset(new THREE.Vector3(2.3, 0, 3.6));
    toast('They got you… you wake up in bed');
  };
  // ---------- navigation mode: click a point (crosshair) to read its coordinates; "P1 x y z · mesh" list stays on screen to quote back
  const picks: { p: THREE.Vector3; what: string }[] = [];
  const pickGroup = new THREE.Group();
  scene.add(pickGroup);
  const pickRay = new THREE.Raycaster();
  const shown = (o: THREE.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  const renderPicks = () => {
    const el = $('picks');
    el.textContent = picks.length ? 'Picked points (plan x, plan y, height z in m) — Z undo · X clear\n' + picks.map((q, i) => `P${i + 1}  x ${q.p.x.toFixed(2)}  y ${q.p.z.toFixed(2)}  z ${q.p.y.toFixed(2)}  · ${q.what}`).join('\n') : '';
    el.classList.toggle('hidden', !picks.length);
    while (pickGroup.children.length) pickGroup.remove(pickGroup.children[0]);
    picks.forEach((q) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff2d55, depthTest: false }));
      m.position.copy(q.p); m.renderOrder = 999; pickGroup.add(m);
    });
  };
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !navMode || tape.active || !player.controls.isLocked || overview || drone.piloting) return;
    pickRay.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hit = pickRay.intersectObjects(scene.children, true).find((h) => (h.object as THREE.Mesh).isMesh && shown(h.object) && h.object.parent !== pickGroup && !(h.object as THREE.Mesh).geometry.type.startsWith('Sphere'));
    if (!hit) { showToast('No surface at the crosshair'); return; }
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3();
    const what = `${hit.object.parent?.name || hit.object.type}${hit.object.name ? '/' + hit.object.name : ''} (normal ${n.x.toFixed(1)}, ${n.z.toFixed(1)}, ${n.y.toFixed(1)})`;
    picks.push({ p: hit.point.clone(), what });
    if (picks.length > 8) picks.shift();
    renderPicks();
    const q = picks[picks.length - 1];
    const text = `P${picks.length}: x ${q.p.x.toFixed(2)}, y ${q.p.z.toFixed(2)}, z ${q.p.y.toFixed(2)} · ${what}`;
    navigator.clipboard?.writeText(picks.map((r, i) => `P${i + 1}: x ${r.p.x.toFixed(2)}, y ${r.p.z.toFixed(2)}, z ${r.p.y.toFixed(2)} · ${r.what}`).join('\n')).catch(() => {});
    showToast(text + '  (all picks copied to the clipboard)', 4000);
  });
  addEventListener('keydown', (e) => {
    if (!navMode || tape.active) return;
    if (e.code === 'KeyX') { picks.length = 0; renderPicks(); }
    if (e.code === 'KeyZ') { picks.pop(); renderPicks(); }
  });
  const toggleRoomLight = () => {
    if (player.world !== hs.world) { toast('The lamps down here stay on'); return; }
    const { label } = roomAt(house, player.pos.x, player.pos.y, player.feet);
    if (!label) { toast('Not inside a room'); return; }
    const ls = roomLights.filter((r) => r.id === label.id);
    const on = !ls.some((r) => r.on);
    ls.forEach((r) => setLight(r, on));
    toast(`${label.id} ${label.name}: light ${on ? 'on' : 'off'}`);
  };
  // K: cycle the scene of the room you stand in: all lights -> evening (ambient dimmed, task halved) -> night lights only -> off
  const cycleRoomScene = () => {
    if (player.world !== hs.world) { toast('The lamps down here stay on'); return; }
    const { label } = roomAt(house, player.pos.x, player.pos.y, player.feet);
    const ls = label ? roomLights.filter((r) => r.id === label.id) : [];
    if (!label || !ls.length) { toast('Not inside a lit room'); return; }
    const next = nextScene(ls[0].scene);
    ls.forEach((r) => setScene(r, next));
    toast(`${label.id} ${label.name}: ${SCENE_NAMES[next]}`);
  };
  const toggleFloorLights = () => {
    const level = levelForFeet(house, overview ? 0 : player.feet);
    const ls = roomLights.filter((r) => r.level === level.id);
    const on = !ls.every((r) => r.on); // some off -> all on; all on -> all off
    ls.forEach((r) => setLight(r, on));
    toast(`${level.name}: all lights ${on ? 'on' : 'off'}`);
  };
  let lTimer: ReturnType<typeof setTimeout> | null = null;
  const pressL = () => {
    if (lTimer) { clearTimeout(lTimer); lTimer = null; toggleFloorLights(); return; }   // second press = double L
    lTimer = setTimeout(() => { lTimer = null; toggleRoomLight(); }, 320);
  };
  // overview: roof / attic buttons and "strip to base level" (roof + attic + ground-floor ceilings off, looking straight into the ground floor)
  const syncOverviewTools = () => {
    $('ov-roof').classList.toggle('on', state.roof);
    $('ov-attic').classList.toggle('on', state.upper);
    const stripped = !state.roof && !state.upper;
    $('ov-base').classList.toggle('on', stripped);
    $('ov-base').innerHTML = stripped ? 'Build back up <kbd>B</kbd>' : 'Strip to base level <kbd>B</kbd>';
  };
  const stripToBase = () => {
    const stripped = !state.roof && !state.upper;
    setRoof(stripped); setUpper(stripped);
    // restored: the roof stays off in overview (it hides the attic), only the attic comes back
    if (stripped && overview) setRoof(false);
    syncToggles();
  };
  const syncToggles = () => {
    syncOverviewTools();
    for (const [k, v] of Object.entries(state)) $(`t-${k}`)?.classList.toggle('on', v);
    $('t-overview').classList.toggle('on', overview);
  };

  function toggleOverview() {
    overview = !overview;
    if (overview) {
      saved = { pos: camera.position.clone(), quat: camera.quaternion.clone() };
      player.controls.unlock();
      camera.position.set(-5, 13, 21);
      orbit.enabled = true;
      orbit.update();
      setRoof(false);
    } else {
      orbit.enabled = false;
      setRoof(true);
      setUpper(true);
      if (saved) { camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat); }
    }
    if (isTouch) { menu.classList.add('hidden'); player.touch.active = !overview; }
    setPlan(state.plan);
    document.body.classList.toggle('overview', overview);
    syncToggles();
  }

  const actions: Record<string, () => void> = {
    plan: () => setPlan(!state.plan),
    roof: () => setRoof(!state.roof),
    upper: () => setUpper(!state.upper),
    lights: () => toggleFloorLights(),
    overview: toggleOverview,
    finish: () => setFinish((finishMode + 1) % 3),
    furniture: () => { furniture.visible = !furniture.visible; for (const s of hs.world.solids) if (s.tag === 'furniture') s.off = !furniture.visible; $('t-furniture').classList.toggle('on', furniture.visible); },
    clinker: () => { look.clinker = !look.clinker; applyLook(); },
    site: () => {
      const g = hs.root.getObjectByName('surroundings')!;
      g.visible = !g.visible;
      for (const s of hs.world.solids) if (s.tag === 'neighbour') s.off = !g.visible;
      $('t-site').classList.toggle('on', g.visible);
    },
  };
  $('t-measure').onclick = () => toggleTape();
  $('ov-roof').onclick = () => { setRoof(!state.roof); syncToggles(); };
  $('ov-attic').onclick = () => { setUpper(!state.upper); syncToggles(); };
  $('ov-base').onclick = stripToBase;
  for (const k of Object.keys(actions)) $(`t-${k}`).onclick = () => { actions[k](); syncToggles(); };
  let navMode = false;
  addEventListener('keydown', (e) => {
    const map: Record<string, string> = { KeyP: 'plan', KeyR: 'roof', KeyU: 'upper', KeyO: 'overview', KeyI: 'finish', KeyF: 'furniture', KeyH: 'site' };
    const a = map[e.code];
    if (navMode && e.code === 'KeyF') { /* flight, handled below */ } else if (a) { actions[a](); syncToggles(); }
    if (e.code === 'KeyM') $('minimap').classList.toggle('hidden');
    if (e.code === 'KeyB' && overview) stripToBase();
    if ((e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') && !e.repeat) stepTime(0.5);
    if ((e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') && !e.repeat) stepTime(-0.5);
    if (e.code === 'KeyL' && !e.repeat) pressL();
    if (e.code === 'KeyK' && !e.repeat) cycleRoomScene();
    if (e.code === 'KeyQ' && !e.repeat) {
      quality.high = !quality.high;
      showToast(quality.high ? 'Quality: photo (ambient occlusion, AgX)' : 'Quality: fast', 2000);
    }
    if (e.code === 'KeyT' && !e.repeat) toggleTape();
    if (tape.active && e.code === 'KeyN') { snap = !snap; tapeStatus(); }
    else if (e.code === 'KeyN' && !e.repeat && !overview) {
      navMode = !navMode;
      if (navMode) player.setGhost(true); else { player.setFly(false); player.teleport(player.pos.x, player.pos.y, player.feet); }   // nav starts as a flying ghost; leaving lands you
      showToast(navMode ? 'Navigation (flying ghost): 1 front · 2 back · 3 dining room · 4 garage side · Space up · left Shift down · F flight · G ghost · click = read point · N exit' : 'Navigation off', 5000);
    }
    if (navMode && !tape.active && !e.repeat && !overview) {
      const sides: Record<string, [number, number, number, string]> = {
        Digit1: [7.5, 22, 0, 'front (entrance + garage)'], Digit2: [7.5, -14, 180, 'back (garden)'],
        Digit3: [-6.5, 5.1, 90, 'dining room (west side)'], Digit4: [26, 11, -90, 'garage side'] };
      const sd = sides[e.code.replace('Numpad', 'Digit')];
      if (sd) { player.world = hs.world; player.teleport(sd[0], sd[1], -0.32, sd[2]); showToast(`View: ${sd[3]}`, 1800); }
      if (e.code === 'KeyF') { player.setFly(!player.fly); showToast(player.fly ? 'Flight on · Space up · left Shift down' : 'Flight off', 2500); }
      if (e.code === 'KeyG') { player.setGhost(!player.ghost); showToast(player.ghost ? 'Ghost mode on: walls, floors and roof no longer block you (flight is on)' : 'Ghost mode off', 2800); }
    }
    if (tape.active && !e.repeat && /^(Digit|Numpad)[0-4]$/.test(e.code)) {
      // from the selected point (first click, else the crosshair): 0 = floor, 1 = nearest wall, 2..4 = second..fourth nearest wall
      const n = e.code.slice(-1);
      const d = n === '0' ? tape.toFloor(hs.world) : n === '1' ? tape.toWall(hs.world) : tape.toNthWall(hs.world, +n);
      const what = n === '0' ? 'floor' : ['', 'nearest', 'second nearest', 'third nearest', 'fourth nearest'][+n] + ' wall';
      const lf = n === '0' ? tape.lastFloor : undefined;
      toast(d === null ? `No ${what} found` : `To ${what}: ${(d * 100).toFixed(1)} cm` + (lf ? ` (floor +${lf.floor.toFixed(2)} m under x ${lf.x.toFixed(2)} y ${lf.y.toFixed(2)} z ${lf.z.toFixed(2)})` : ''));
    }
    if (tape.active && (e.code === 'KeyZ' || e.code === 'Backspace')) tape.undo();
    if (e.code === 'KeyX' && tape.count) { tape.clear(); toast('Measurements cleared'); }
    if (e.code === 'KeyE' && !overview) nearestDoor()?.toggle();
    if (e.code === 'KeyJ' && !e.repeat && !overview && !navMode) placePortal();
    if (e.code === 'KeyG' && hs.garage && !navMode) {
      hs.garage.setVariant(hs.garage.variant + 1);
      showToast(`Garage door: ${hs.garage.label}`, 3500);
    }
  });
  // ---------- facade designs (facade.ts): a style fills in a "look"; every colour in it can then be overridden by hand
  interface Look { clinker: boolean; clinkerColor: string; styleId: string; raw: boolean; wall: string; plinth: string; gate: { color: string; wood: boolean }; door: string; door2: string; layers: Layer[] }
  const lookOf = (st: FacadeStyle): Look => ({ clinker: !!st.clinker, clinkerColor: CLINKER_DEFAULT, styleId: st.id, raw: st.id === 'raw', wall: st.wall, plinth: st.plinth, gate: { ...st.gate }, door: st.door, door2: st.door2, layers: st.layers });
  let facadeIdx = 0;
  let look = lookOf(FACADE_STYLES[0]);
  const facadeBtns: HTMLButtonElement[] = [];
  const colourRows: Record<string, { sync: () => void }> = {};
  const doorById = (id: string) => hs.doors.find((d) => (d as { id?: string }).id === id) as { recolor: (hex: string) => void } | undefined;
  const foamMap = hs.entrance?.foam.map ?? null;
  const applyLook = () => {
    applyFacadeUniforms({ id: look.raw ? 'raw' : 'x', wall: look.wall, plinth: look.plinth, layers: [...look.layers, ...(look.clinker ? clinkerLayers(look.clinkerColor) : [])] });
    hs.garage?.setLook(look.gate.color, look.gate.wood);
    // slab over the entrance recess: bare concrete as built; with a facade design it is replaced by plastered wall geometry (one continuous plane with the piers and the wall above)
    for (const sm of hs.soffits) {
      const entr = sm.name === 'entrance-slab';
      sm.visible = look.raw || !entr;
      sm.material = look.raw ? [mats.slabConcrete, mats.slabConcrete, mats.slabConcrete] : [mats.facade, mats.facade, mats.wallTop];
    }
    const ec = hs.root.getObjectByName('entrance-ceiling'); if (ec) ec.visible = !look.raw;
    if (hs.entrance) {                      // entrance recess: raw concrete as built, or rendered like the rest of the facade
      hs.entrance.raw.visible = look.raw;
      hs.entrance.foamGroup.visible = look.raw;   // finished facade: the foam is rendered over (plastered), see 'entrance-ceiling'
      const f = hs.entrance.foam;
      f.color.set(look.raw ? '#ffffff' : look.wall);
      f.map = look.raw ? foamMap : null; f.needsUpdate = true;
    }
    doorById('Dz1')?.recolor(look.door);
    doorById('Dz2')?.recolor(look.door2);
    const st = FACADE_STYLES[facadeIdx];
    const custom = look.styleId === 'custom';
    facadeBtns.forEach((b, j) => b.classList.toggle('on', !custom && j === facadeIdx));
    $('ov-facade').textContent = `Facade: ${custom ? st.name + ' (modified)' : st.name}`;
    for (const r of Object.values(colourRows)) r.sync();
    try { localStorage.setItem('facadeLook', JSON.stringify({ id: FACADE_STYLES[facadeIdx].id, look })); } catch { /* private mode */ }
  };
  const setFacade = (i: number, announce = true) => {
    facadeIdx = ((i % FACADE_STYLES.length) + FACADE_STYLES.length) % FACADE_STYLES.length;
    const keepClinker = look.clinkerColor;                 // a picked clinker colour survives a change of design
    look = { ...lookOf(FACADE_STYLES[facadeIdx]), clinkerColor: keepClinker };
    applyLook();
    if (announce) showToast(`Facade: ${FACADE_STYLES[facadeIdx].name}. ${FACADE_STYLES[facadeIdx].tag}`, 4000);
  };
  const facadeBox = $('facades');
  FACADE_STYLES.forEach((st, i) => {
    const b = document.createElement('button');
    b.innerHTML = `<span class="sw" style="background:${st.wall}"></span><span class="sw" style="background:${st.layers[0]?.a ?? st.plinth}"></span>${st.name}`;
    b.title = st.tag;
    b.onclick = () => setFacade(i);
    facadeBtns.push(b); facadeBox.appendChild(b);
  });
  // colour rows: preset swatches + free picker, for each part
  const rows: { key: 'wall' | 'plinth' | 'gate' | 'door' | 'door2'; label: string; pal: Swatch[] }[] = [
    { key: 'wall', label: 'Walls', pal: PAL_WALL }, { key: 'plinth', label: 'Plinth', pal: PAL_WALL },
    { key: 'gate', label: 'Garage door', pal: PAL_GATE },
    { key: 'door', label: 'Entrance door', pal: PAL_DOOR }, { key: 'door2', label: 'Back door', pal: PAL_DOOR },
  ];
  const colBox = $('colours');
  for (const r of rows) {
    const row = document.createElement('div'); row.className = 'crow';
    const lab = document.createElement('span'); lab.className = 'clab'; lab.textContent = r.label; row.appendChild(lab);
    const cur = () => (r.key === 'gate' ? look.gate.color : look[r.key]);
    const set = (c: string, wood = false) => {
      if (r.key === 'gate') look.gate = { color: c, wood }; else look[r.key] = c;
      if (r.key === 'wall' || r.key === 'plinth') look.raw = false;   // plastered / painted walls instead of raw blocks
      look.styleId = 'custom'; applyLook();
    };
    const sws = r.pal.map((p) => {
      const b = document.createElement('button'); b.className = 'cs'; b.title = p.n + (p.wood ? '' : ''); b.style.background = p.c;
      if (p.wood) b.classList.add('wood');
      b.onclick = () => set(p.c, !!p.wood); row.appendChild(b); return { b, p };
    });
    const inp = document.createElement('input'); inp.type = 'color'; inp.title = 'Any colour'; inp.className = 'cpick';
    inp.oninput = () => set(inp.value, false); row.appendChild(inp);
    colBox.appendChild(row);
    colourRows[r.key] = { sync: () => {
      const c = cur().toLowerCase(); inp.value = c;
      for (const { b, p } of sws) b.classList.toggle('on', p.c.toLowerCase() === c && !!p.wood === (r.key === 'gate' ? look.gate.wood : false));
    } };
  }
  // clinker facing (Cerrad Piatto Sand) at the entrance and under the kitchen window: on top of any design
  const clk = document.createElement('button');
  clk.className = 'clinker-toggle';
  clk.onclick = () => { look.clinker = !look.clinker; applyLook(); };
  colBox.appendChild(clk);
  // entrance door: temporary OSB door as it stands on site, or the planned Barański DB 107
  type Variant = { variant?: string; id?: string; active?: boolean; setActive?: (a: boolean) => void };
  const entranceDoors = hs.doors.filter((d) => (d as Variant).id === 'Dz1') as unknown as Variant[];
  if (entranceDoors.some((d) => d.variant === 'temporary')) {
    const eb = document.createElement('button');
    eb.className = 'clinker-toggle';
    const syncDoor = () => { const t = entranceDoors.find((d) => d.variant === 'temporary')!.active; eb.classList.toggle('on', !!t); eb.textContent = `Entrance door: ${t ? 'temporary OSB door (as on site now)' : 'planned Barański DB 107'}`; };
    eb.onclick = () => { const t = entranceDoors.find((d) => d.variant === 'temporary')!.active; for (const d of entranceDoors) d.setActive?.(d.variant === 'temporary' ? !t : !!t); syncDoor(); };
    colBox.appendChild(eb); syncDoor();
  }
  colourRows.clinker = { sync: () => { $('t-clinker').classList.toggle('on', look.clinker); clk.classList.toggle('on', look.clinker); clk.textContent = `Clinker slips Cerrad Piatto Sand 30×7.4 (entrance + under kitchen window, optional on any design): ${look.clinker ? 'on' : 'off'}`; } };
  // clinker colour: the Cerrad Piatto tones plus any colour (the entrance recess and under the kitchen window)
  {
    const row = document.createElement('div'); row.className = 'crow';
    const lab = document.createElement('span'); lab.className = 'clab'; lab.textContent = 'Clinker colour'; row.appendChild(lab);
    const setClinker = (c: string) => { look.clinkerColor = c; look.clinker = true; applyLook(); };
    const sws = PAL_CLINKER.map((p) => {
      const b = document.createElement('button'); b.className = 'cs'; b.title = `Piatto ${p.n}`; b.style.background = p.a; b.onclick = () => setClinker(p.a); row.appendChild(b); return { b, p };
    });
    const inp = document.createElement('input'); inp.type = 'color'; inp.title = 'Any colour'; inp.className = 'cpick'; inp.oninput = () => setClinker(inp.value); row.appendChild(inp);
    colBox.appendChild(row);
    colourRows.clinkerColour = { sync: () => { inp.value = clinkerPair(look.clinkerColor).a; for (const { b, p } of sws) b.classList.toggle('on', p.a.toLowerCase() === look.clinkerColor.toLowerCase()); } };
  }
  $('ov-facade').onclick = () => setFacade(facadeIdx + 1);
  addEventListener('keydown', (e) => { if (e.code === 'KeyV' && !e.repeat) setFacade(facadeIdx + (e.shiftKey ? -1 : 1)); });
  try {
    const saved = JSON.parse(localStorage.getItem('facadeLook') ?? 'null');
    const savedIdx = FACADE_STYLES.findIndex((f) => f.id === saved?.id);   // a design that was removed is simply forgotten
    if (saved?.look && savedIdx >= 0) { facadeIdx = savedIdx; /* clinker always starts from the design's own setting */ const { roof: _r, clinker: _c, ...keep } = saved.look; look = { ...lookOf(FACADE_STYLES[facadeIdx]), ...keep }; }
  } catch { /* ignore */ }
  applyLook();

  syncToggles();

  $('start').onclick = () => {
    if (overview) toggleOverview();
    walkIn();
  };
  player.controls.addEventListener('lock', () => { menu.classList.add('hidden'); });
  player.controls.addEventListener('unlock', () => { drone.stop(camera); if (!overview && !stuff.overlay.isOpen) menu.classList.remove('hidden'); });
  renderer.domElement.addEventListener('click', () => { if (!isTouch && !overview && !player.controls.isLocked) player.controls.lock(); });
  $('back').onclick = () => toggleOverview();

  // handle for automated screenshots / debugging from the console
  Object.assign(window, { dom3d: { stuff, under, mining, drone, pilot, lifts, goTo, homes, loot, portal, mirror, placePortal, setDimension, giveKey: () => { keys++; renderInventory(); }, givePieces: () => { pieces = PIECES_NEEDED; renderInventory(); }, spawnBoss, dog, skeletons, parrot, zombies, setFacade, setLook: (patch: Partial<Look>) => { look = { ...look, ...patch, styleId: 'custom' }; applyLook(); }, player, camera, actions, house, world: hs.world, scene, renderer, menu, doors: hs.doors, roomLights, setLight, pressL, tape, quality } });

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    sceneRT.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
  });

  const ladders = hs.doors.filter((d): d is LoftLadder => d instanceof LoftLadder);
  player.ladders = ladders;
  const nearestDoor = () => {
    let best = null as (typeof hs.doors)[number] | null, bd = Infinity;
    const look = new THREE.Vector3(); camera.getWorldDirection(look); look.y = 0; look.normalize();
    if (stuff.inMini) return null;
    const pitch = new THREE.Vector3(); camera.getWorldDirection(pitch);
    for (const d of hs.doors) {
      if ((d as { active?: boolean }).active === false) continue;
      const dist = Math.hypot(d.center[0] - player.pos.x, d.center[1] - player.pos.y);
      const facing = dist > 0.3 ? ((d.center[0] - player.pos.x) * look.x + (d.center[1] - player.pos.y) * look.z) / dist : 1;
      // cupboards are low: they give way to doors, screens and lifts unless you look down at them
      const low = (d as { cupboard?: boolean }).cupboard ? (pitch.y < -0.3 ? -0.3 : 0.9) : 0;
      const score = dist + (1 - facing) * 1.2 + low;
      if (dist < 3 && score < bd && Math.abs(player.feet - d.floorZ) < 1.2) { bd = score; best = d; }
    }
    return best;
  };

  if (isTouch) {
    $('start').textContent = 'Tap to walk in';
    $('t-measure').style.display = 'none';
    document.querySelector('.help')!.innerHTML = '<span>Left stick — walk (push to the rim to run)</span><span>Drag the view — look around</span><span>Buttons: Door · Light (double tap = whole floor) · Scene · Crouch · Menu</span>';
    initTouch(player, renderer.domElement, {
      door: () => nearestDoor()?.toggle(),
      light: pressL,
      scene: cycleRoomScene,
      menu: () => { player.touch.active = false; player.touch.x = player.touch.y = 0; menu.classList.remove('hidden'); },
    }, () => player.touch.active && !overview);
  }

  // ---------- wait for textures, compile shaders, draw one hidden frame, then reveal
  await stage(0.68, 'Loading textures…');
  while (tex.total > tex.loaded) {
    progress(0.68 + 0.22 * (tex.loaded / Math.max(1, tex.total)), `Loading textures ${tex.loaded}/${tex.total}…`);
    await new Promise((r) => setTimeout(r, 80));
  }
  updateLightPool(camera.position);
  await stage(0.92, 'Compiling shaders…');
  try { await renderer.compileAsync(scene, camera); } catch { /* the first real frame compiles them anyway */ }
  await stage(0.97, 'Preparing the first frame…');
  renderer.setRenderTarget(sceneRT); renderer.render(scene, camera); renderer.setRenderTarget(null); composer.render(0);
  progress(1, 'Ready');
  hideLoader();

  // ---------- loop
  const timer = new THREE.Timer();
  timer.connect(document);
  let lastRoom = '';
  let lastLevel = '';
  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = timer.getDelta();
    for (const d of hs.doors) d.update(dt);
    if (drone.piloting) eye.set(player.pos.x, player.feet + 1.72, player.pos.y); else eye.copy(camera.position);
    {
      const now = camera.position.y < gz - 1.2 && !overview;
      const night = drone.piloting && sunElev < 0;
      if (now !== below || night !== nightCam) { below = now; nightCam = night; applySun(); }
      under.group.visible = below; hs.root.visible = !below; apples.visible = !below && appleCd <= 0;
      realCreatures.visible = !below && dimension === 'real'; mirror.group.visible = !below && dimension === 'mirror';
      portal.group.visible = !below && portal.placed;
    }
    tickSimClock();
    if (stuff.inMini) { apples.visible = false; realCreatures.visible = mirror.group.visible = false; }
    stuff.update(dt, !overview && !drone.piloting, below);
    hs.root.visible = !below && !stuff.inMini;
    if (stuff.inMini) portal.group.visible = false;
    if (stuff.inMini) { /* time stands still for the monsters while you are away */ }
    else if (dimension === 'real') {
      spawnT += dt;
      if (spawnT >= 60) { spawnT = 0; const n = spawnWave(); if (bossRose && sunElev < -4) toast('A BOSS rises! Only your light can kill it – keep the dog and the macaw away'); else if (n && sunElev < -4) toast(n === 1 ? 'Another zombie rises…' : `${n} zombies rise…`); }
      for (let i = zombies.length - 1; i >= 0; i--) {
        const z = zombies[i];
        z.update(dt, sunElev < -4, eye);
        if (z.dead) { realCreatures.remove(z.group); zombies.splice(i, 1); }
      }
      parrot.update(dt, zombies, eye);
      for (let i = skeletons.length - 1; i >= 0; i--) { skeletons[i].update(dt, sunElev < -4); if (skeletons[i].dead) { realCreatures.remove(skeletons[i].group); skeletons.splice(i, 1); } }
      dog.update(dt, skeletons, eye);
      for (const z of zombies) {                       // the boss knocks the dog and the macaw down
        if (!z.isBoss || !z.risen) continue;
        const zp = z.group.position;
        if (Math.hypot(dog.group.position.x - zp.x, dog.group.position.z - zp.z) < 1.5) dog.knockDown(4);
        if (parrot.free && parrot.position.distanceTo(new THREE.Vector3(zp.x, zp.y + 1.5, zp.z)) < 2.2) parrot.knockDown(4);
      }
    } else mirror.update(dt, eye);
    shotCd -= dt;
    if (beamT > 0) { beamT -= dt; if (beamT <= 0) { beam.visible = false; flash.intensity = 0; } else (beam.material as THREE.MeshBasicMaterial).opacity = 0.7 * (beamT / 0.14); }
    if (hurtT > 0) { hurtT -= dt; hurt.style.opacity = String(Math.max(0, Math.min(0.85, hurtT / 1.2 * 0.85))); }
    invuln -= dt;
    mining.update(dt, player.world === under.world && !overview && !drone.piloting);
    drone.update(dt);
    under.update(dt);
    umapT += dt;
    if (umapOpen && umapT > 0.2) drawUmap();
    loot.update(dt, dimension, player.pos.x, player.pos.y, player.feet, !overview && !player.ghost && !stuff.inMini);
    if (!overview && !navMode && !drone.piloting && !stuff.inMini && player.world === hs.world && portal.update(dt, player.pos.x, player.pos.y, player.feet)) {
      setDimension(dimension === 'real' ? 'mirror' : 'real');
      toast(dimension === 'mirror' ? 'The mirror world. Only your light can hurt what lives here' : 'Back home', 3500);
    }
    if (stuff.inMini) { /* no monsters here */ }
    else if (!overview && invuln <= 0 && dimension === 'mirror') {
      const m = mirror.monsters.find((m) => m.caught);
      if (m) loseLife(m);
    } else if (!overview && invuln <= 0) {
      const zc = zombies.find((z) => z.caught);
      if (zc) loseLife(zc);
      else { const sk = skeletons.find((k) => k.touches(eye)); if (sk) loseLife(sk); }
    }
    if (overview) {
      orbit.update();
    } else if (drone.piloting) {
      drone.fly(dt, camera);
      $('room-name').textContent = drone.recording ? '● DRONE · recording' : 'DRONE';
      $('room-meta').textContent = `height ${(drone.group.position.y - gz).toFixed(1)} m · R record · E exit`;
      lastRoom = '';
      const hint = $('hint'); hint.classList.add('hidden');
      minimap.draw(house.levels[0], drone.group.position.x, drone.group.position.z, player.yaw(), null, site.planDownBearingDeg, house.surroundings?.plot,
        zombies.filter((z) => z.risen).map((z) => ({ x: z.group.position.x, y: z.group.position.z, color: z.isBoss ? '#c04bff' : '#5fd35f' })));
    } else {
      player.update(dt);
      // the underground has a ceiling
      if (player.world === under.world && player.feet > under.floorY + UNDER_HEIGHT - player.height) { player.feet = under.floorY + UNDER_HEIGHT - player.height; }
      const { level, label } = roomAt(house, player.pos.x, player.pos.y, player.feet);
      const key = `${level.id}|${label?.id ?? ''}`;
      if (stuff.inMini) {
        lastRoom = '';
        $('room-name').textContent = 'Mini-world';
        $('room-meta').textContent = `${stuff.voxels.blocks.size} blocks · 6 × 6 m`;
      } else if (player.world === under.world) {
        lastRoom = '';
        $('room-name').textContent = under.nameAt(player.pos.x, player.pos.y);
        $('room-meta').textContent = 'Underground';
      } else if (key !== lastRoom) {
        lastRoom = key;
        $('room-name').textContent = label ? `${label.id} · ${label.name}` : 'Outside';
        $('room-meta').textContent = label ? `${level.name} · ${label.area.toFixed(2)} m² (per plan)` : level.name;
      }
      if (level.id !== lastLevel) { lastLevel = level.id; setPlan(state.plan); }
      const near = nearestDoor();
      const hint = $('hint');
      hint.textContent = near ? `${isTouch ? 'Door button' : 'E'} — ${near.prompt ?? `${near.open ? 'close' : 'open'} ${near.noun ?? 'door'}${near.noun ? '' : ` · ${near.label}`}`}${near === hs.garage ? '  ·  G — next design' : ''}` : '';
      const climbing = ladders.map((l) => l.hint(player)).find(Boolean);
      if (climbing) hint.textContent = climbing;
      const rock = !near && player.world === under.world && mining.aimingAtRock;
      if (rock) hint.textContent = `Click to mine · ${TIERS[mining.tier].name} pickaxe`;
      hint.classList.toggle('hidden', !near && !climbing && !rock);
      minimap.draw(level, player.pos.x, player.pos.y, player.yaw(), label?.id ?? null, site.planDownBearingDeg, house.surroundings?.plot, [
        ...loot.markers(dimension),
        ...(portal.placed ? [{ x: portal.group.position.x, y: portal.group.position.z, color: '#ff6bd0' }] : []),
        ...(dimension === 'mirror' ? mirror.markers() : [...zombies.filter((z) => z.risen).map((z) => ({ x: z.group.position.x, y: z.group.position.z, color: z.isBoss ? '#c04bff' : '#5fd35f' })),
        ...skeletons.filter((k) => k.risen).map((k) => ({ x: k.group.position.x, y: k.group.position.z, color: '#f2f2ea' })),
        { x: dog.group.position.x, y: dog.group.position.z, color: '#c9803c' },
        ...(parrot.free ? [{ x: parrot.group.position.x, y: parrot.group.position.z, color: '#ffd23a' }] : [])])]);
      if (player.world === under.world) under.drawMap(minimap.canvas, player.pos.x, player.pos.y, player.yaw());
      minimap.canvas.style.visibility = stuff.inMini ? 'hidden' : '';
      $('coords').textContent = `x ${player.pos.x.toFixed(2)}  y ${player.pos.y.toFixed(2)}  level ${player.feet >= 0 ? '+' : ''}${player.feet.toFixed(2)} m${player.crouch ? '  · crouching' : ''}${player.ghost ? '  · GHOST' : player.fly ? '  · FLYING' : ''}${navMode ? '  · NAV' : ''}`;
    }
    tape.update(innerWidth, innerHeight, snap);
    updateLightPool(overview ? orbit.target : camera.position);
    for (const h of homes) h.cull(camera.position);
    {   // lamps and the sun's shadow box follow you into a neighbour house
      const near = overview ? undefined : homes.find((h) => h.contains(camera.position.x, camera.position.z))
        ?? homes.find((h) => h.open && Math.hypot(h.center[0] - camera.position.x, h.center[1] - camera.position.z) < 6);
      const lamps = near ? [...near.lamps].sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position)) : [];
      const shownLamps = below ? [...under.lamps].sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position)) : lamps;
      homeLamps.forEach((l, i) => { l.intensity = shownLamps[i] ? 7 : 0; l.distance = below ? 12 : 9; if (shownLamps[i]) l.position.copy(shownLamps[i]); });
      const cx = stuff.inMini ? MINI.x + 3 : near ? near.middle[0] : 7, cz = stuff.inMini ? MINI.y + 3 : near ? near.middle[1] : 6.5;
      if (center.x !== cx || center.z !== cz) {
        sun.position.x += cx - center.x; sun.position.z += cz - center.z;
        center.set(cx, 3, cz); sun.target.position.copy(center);
      }
    }
    if (quality.high) {
      renderer.setRenderTarget(sceneRT);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      composer.render(dt);
    } else renderer.render(scene, camera);
    stuff.capture(renderer.domElement, dt);
    if (drone.piloting) drone.capture(dt, renderer.domElement, drone.recording ? zombiesInView() : 0, $('sim-when').textContent ?? '');
  });
}

main().catch((e) => {
  document.body.innerHTML = `<pre style="padding:16px;color:#b00">${String(e?.stack ?? e)}</pre>`;
});
