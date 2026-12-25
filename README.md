# dom-3d — house walkthrough (stage 1)

First-person walkthrough of the house, generated from the architect's PDF plans
(kept locally, not in the repo) and the window offers (`plany\okna`).

## Run

```bash
npm install
npm run dev          # http://localhost:5173  (open it in the Windows browser)
```

Controls: click to walk in · `WASD` walk (2.6 m/s) · `Shift` run (5.5 m/s) · `Q` render quality (photo: ambient occlusion + sky lighting + AgX tone mapping / fast) · `C` crouch · `N` navigation mode (`1` front, `2` back, `3` dining room terrace, `4` garage side, `F` flight like Minecraft: Space up / left Shift down; N starts as flying ghost, `G` ghost: pass through any obstacle; click = read the point under the crosshair (x, y, z + which mesh; listed bottom-left, copied to clipboard; Z undo, X clear); `V` = next facade design) · mouse look ·
`P` plan overlay on the floor · `R` roof · `U` attic · `L` light in your room, `L L` (double) all lights on your floor (lighting design per room in `lighting` in the config: opal ceiling lamps in rooms, 3 dining pendants, LED downlights only in hall/corridors/bathrooms, kitchen beam strip, bathroom mirror strip, garage/utility battens) · `O` overview (orbit) · `M` minimap · `T` tape measure (click two points at the crosshair, distance in cm; `N` vertex snap, `Z` undo, `X` clear) · `Esc` menu (teleport to any room).

## Checks

`npm run build` type-checks and builds. `npm run smoke` (against `npm run preview`) loads the built site headless and fails on any page error or HTTP 4xx/5xx; CI runs it before deploying. Headless tools in `tools/` (`walktest`, `gaps`, `shot`) find Chromium via `$CHROME_PATH` or the newest `~/.cache/ms-playwright/chromium-*` (`npx playwright-core install chromium`).
`public/house.json` is committed output of `npm run data`: after editing `data/house-config.json` re-run it and commit both.

## How the model is made

`npm run data` (Python, `tools/build_house.py`) reads the vector PDFs and writes `public/house.json`:

| What | Source |
|---|---|
| Walls (both floors) | bold 1.44 pt outlines in *Rzut parteru* / *Rzut poddasza*, polygonized, 1 pt = 3.5278 cm at 1:100 |
| Rooms & floor areas | spaces enclosed by walls + openings; areas match the plan tables to ±0.1 m² |
| Roof | planes read from *Rzut dachu*: main ridge +8.48, cross-gables +7.59 / +7.55, garage hip +6.39, pitch 38° |
| Openings, heights, stairs | hand-entered in **`data/house-config.json`** (from plans, sections A-A / B-B and the WIKĘD offers) |

Edit `data/house-config.json` and re-run `npm run data` to correct anything (window positions/heights, room names,
spawn point, roof thickness). Requires the Python venv: `python3 -m venv .venv && .venv/bin/pip install pymupdf shapely pillow`.

Orientation (fitted on the geoportal orthophoto, `site` in the config): the entrance/garage side (plan down) faces **115° (ESE)**, plan right faces 25° (NNE). Sun is computed for 53.19°N 18.08°E; set month and time in the menu. The minimap has a north arrow.

## Plot and neighbourhood

`H` shows / hides it: building plot **86/32** (Osielsko, 768 m²) as a red line with corner posts (also dashed on the minimap), neighbouring parcel lines, roads, neighbour houses as plain blocks with hip roofs, and winter vegetation. From the site photos of 2026-12-05 (hand-entered in `data/neighbourhood.json`, positions and heights estimated): young pines with bare birches and oaks, dry goldenrod and grass, the plot's wire fence on wooden posts (opening in front of the garage assumed), the neighbour's thuja hedges and lawn, street fences, house no. 20 with a gable roof, a shed, a car, doors and windows on the walls facing us. Neighbour houses and trees cast sun shadows, visible within about 22 m of the house; their heights are assumed and the ground is flat, so treat these shadows as indicative. Parcels and registered buildings come from the national cadastre (GUGiK ULDK): `tools/fetch_surroundings.py` writes `data/surroundings.json`, `npm run data` converts it to plan coordinates. The house position on the plot (`site.origin2180`) is fitted on the 2024 orthophoto (construction stage). The 2025 one, with the finished roof, differs by about 2.5–3 m (aerial photos lean tall objects), so treat the position as ±3 m. It is then set so that every wall is at least 4.2 m from the boundary, as kept on site; the distances in the model are not measurements.

## Rendering

- Photo-scanned PBR materials (colour + normal + roughness) from Poly Haven (CC0), fetched and colour-graded by
  `tools/fetch_textures.py` into `public/textures/` (screed floor, white plaster, raw pine boarding, oak veneer, wool, linen, jute, grass, paving).
- Sky lighting: the sky (with static clouds) is pre-filtered into an environment map.
- Ambient occlusion (GTAO) on the real depth buffer, AgX tone mapping; furniture has rounded edges.

## Current-state assumptions (stage 1)

- Floors: raw concrete screed at finished level ±0.00 (garage −0.15, attic +3.34, room 2/8 +2.99).
- Floors: one continuous concrete surface per floor height, running through all doorways (no sill blocks in doors).
- Inside walls and ceilings (incl. the attic plasterboard) finished with smooth putty and matt white paint, ahead of the site; ground-floor ceilings at +2.93 (+2.57 in the garage and under the stair landing and 2/7, per section B-B). Upper floors are shown at the finished levels +3.34 / +2.99: the 10 cm EPS + 5 cm screed laid on site is layer B of the plan, leaving about 2 cm for the covering. 2/7 has the same ceiling level as the hall (about +6.15, inferred from the sections).
- Outside (site photos, Oct 2026): raw aerated-concrete blocks with a grey concrete ring-beam band at slab level; no render/EPS yet (EPS only in patches, not modelled).
- Anthracite metal flashing around all roof edges (verge + eaves), per site photo.
- Planned attic ceiling (key `I`: off → insulation → finished): flat plasterboard ceiling 2.80 m above each room floor; slopes: 5 cm vent gap, 15 cm wool between rafters, 15 cm under, 2×12.5 mm plasterboard; 30 cm wool on the flat ceiling (`atticFinish` in the config).
- Covered terrace and entrance canopy: overhanging slab, bare concrete underside.
- Roof underside: full pine boarding on the rafters (as on the photos), also under the overhangs.
- Attic: no ceiling yet — the underside of the roof (rafters 8×16 every ~90 cm + membrane) is visible.
  Rafters are 3D timbers 8×20 cm every ~90 cm (spacing assumed), plumb-cut at the eaves; hip/valley rafters same.
  Collar ties (jętki) 2×4×20 cm: J1 main roof underside +6.79, J2 west gable +6.59, east gable +6.55 (assumed).
  The roof plane is the underside of the rafters; membrane on the rafters, tiles `roof.thickness` (0.34 m) above.
- Entrance walls as on site (photos 2026-11-21): raw concrete piers either side of the recess, concrete lintel over the door opening, bare sand in front with a crushed-stone pad at the threshold (no paving yet). The door stays the planned one; the temporary OSB door seen on site (hinged on the right, opens outward, fixed OSB panel instead of the sidelight) is switchable in the facade menu ("Entrance door").
- Planned front door Dz1: Barański DB 107 (linia Retro) in RAL 5011 with sidelight W1, opens inward (owner, 2026-12-01). Leaf layout (3 raised panels), brass hardware and hinge side (left, owner's choice; the drawing has it on the sidelight side), four hinges and the sidelight bars follow the product drawing on baranskidrzwi.pl. Opens/closes with `E`.
- Juliet balconies on the 4 attic balcony doors built from `balkon_francuski/*.dxf` (posts, 3 rails, balusters, rings, fixed anthracite, same as the roof tiles; facade designs do not change it).
- One downstand beam between kitchen and dining (24 cm wide, underside +2.63 read from the plan label 311/263).
- Garage door: Hörmann LPU 67 Thermo, L-ribbed, matt RAL 7016 anthracite (chosen, A); alternatives B oak Decograin, C flat RAL 5011 — `G` cycles, `E` opens.
- Bays (east/west gables): walls rise to the bay roof only over the bay walls (`wallRect`, measured on Elewacje); the bay roof rakes overhang the main roof. Slots are closed only inside the house walls (bay side-wall triangles); `tools/gaps.mjs` checks for holes.
- No interior doors installed; the side door Dz2 and the garage gate are shown as open frames.
- Windows per the WIKĘD offers (confirmed by owner): black HS 2440 in OB1 (arcade, opening widened symmetrically
  from 1.80 m), HS MOVE 1935 in W2 (kitchen/dining). Kitchen corner window glazing meets at the corner.
- Roof covering: Braas Turmalin, Anthrazit (matt engobe), per the Braas datasheet GD 356 (03/2016): tile 475 x 280 mm, cover width 240 mm, cover length 355–380 mm (each roof face gets a whole number of courses, first nose at the eave, first column at the verge), 25–30 mm thick, laid in straight columns, 11.0–11.7 tiles/m², 4.4 kg, minimum pitch 25°.
- All window frames incl. both HS sliding doors in Winchester wood decor. Loft ladder 60×120 in the ceiling of 2/7, long side from the window towards the corridor door (owner's choice; the plan draws the hatch in 2/1), four downlights beside it. `E` opens it: the lid swings down and the ladder comes down towards the window; walk to its foot facing the corridor and press `W` to climb onto boards laid on the collar ties (`S` to come down). Part of the finished ceiling layer (`I`).
- Roof windows 78×118 (2× over 2/6, 2× over 2/8), roof hatch 45×55,
  chimney 0.88×0.74 to +8.99 in grey clinker — all positioned from *Rzut dachu* (`roofItems` / `chimney` in the config).

## Game: keys, neighbour houses, portal

- Every neighbour house (16) has a hollow shell, a locked front door and a random interior, new on each page load (`src/interiors.ts`).
- A defeated boss drops a key. One key unlocks one house (`E` at the door).
- 4 portal pieces: one in your house, one on the plot, and one in each of the first two houses you unlock. `J` places the portal in front of you (and moves it later).
- Through the portal is the mirror world (`src/mirror.ts`): the same layout under a violet sky, with wisps, stalkers and the Warden boss, which also drops keys. Zombies, skeletons, the dog and the macaw stay at home.
- Progress is not saved. Console helpers: `dom3d.giveKey()`, `dom3d.givePieces()`, `dom3d.spawnBoss()`.

### Tower, underground and drone

- **Tower** on the plot, left of the garage front: a stair winds up to the roof deck (`src/tower.ts`); the drone docks there.
- **Lifts** (`E`) in the tower, your garage and every neighbour house lead to the underground level (`src/underground.ts`). A neighbour's lift stays locked until that house is unlocked (a key works from below too).
- **Underground:** great hall, treasure room, mine, and tunnels to every lift.
- **Mine:** take the pickaxe from the chest in the great hall, click on rock. The anvil upgrades it: Wooden → Iron → Golden → Diamond (diamond ore needs at least iron).
- **Drone:** use any computer (your own, the hall's, a neighbour's). `W A S D`, `Space` / left `Shift`, mouse; `R` record, `H` back to the tower, `E` exit. It has night vision. Up to a minute of footage, kept until reload.
- **Treasures:** the mine also holds silver, platinum, rubies, emeralds and quartz. With the diamond pickaxe, everything but stone and iron goes to the safe at the back of the vault (`E` opens it).
- **Map:** `Tab` pulls out a map of the underground: entrances, treasury, mine.
- The tower has a door (`E`).
- **TVs** (yours, the neighbours', underground) play the footage; `E` on a TV opens the channel menu.

## Cupboards, computers and the mini-world (`src/stuff/`)

- **Cupboards** (`E`, look down a little): wardrobes, kitchen cupboards, chests of drawers and cabinets, in your house and the neighbour houses, filled anew on each page load. Everything one-of-a-kind is somewhere in your own house.
- **Finds:** camera, radio, flash drive, 4 music discs, 4 games, Notepad and Paint install discs, food (+1 life), sword / spear / crossbow, and the wand. `Enter` (or 🎒) opens the bag; `1` light, `2` weapon (again: next), `3` wand, `4` camera, `5` building blocks.
- **Computers:** drone, mini-world builder, photos, videos, music, and the apps and games you have found.
- **Videos:** with the camera in hand, right click or `R` records (up to a minute each, 6 kept). Videos on a computer plays camera and drone films and copies them to the flash drive (6 films).
- **TVs** (`E`): 4 sheep videos, 4 tutorials, camera videos, drone recordings and the flash drive's films; all TVs share one broadcast. The sheep and tutorials are drawn by `shows.ts`.
- **Radio:** three music stations and a Tutorial Hour read aloud by the browser's voice (also shown as text).
- **Backpack:** the safe in the underground treasure room takes it, with everything found so far, and gives it back.
- **Mini-world:** cast the wand, walk into the green portal: a 6 × 6 × 6 m meadow with dogs, cats, chickens and a rabbit, no monsters (time stands still for them at home). Left click removes a block, right click places one, `[` `]` or `6`–`9` change the block, `F` flies. The portal behind you leads home.
- **Back home:** edit the creation on a computer, or unfold it on the plot from the bag and keep building with `5`, up to 12 × 12 × 10 m.
- The creation, notepad text and painting are saved in the browser; finds and photos last until reload. Console helper: `dom3d.stuff.take('wand')`.

## Dev tools

- `node tools/shot.mjs <outDir> '<views json>'` — headless screenshots (needs the dev server running).
- `node tools/walktest.mjs` — simulated walking with fixed time steps (doorways on both floors, stairs, balcony stop, front door).

## Interior design (v1)

`F` toggles furniture (`furniture` in the config, `src/furniture.ts`). Ground-floor day zone follows the architect's furniture on *Rzut parteru*: kitchen L-counter with sink under the window, tall fridge column, bar counter with 3 stools on the dining side of the beam, 6-seat oak table, 3-seat sofa + loveseat, coffee table, TV wall. Lights follow it: 3 pendants over the bar (between kitchen and dining), linear pendant over the table, ceiling lamps over the sofa area and in the kitchen. With the attic hidden (`U`) the ground-floor ceilings hide too, so the overview (`O`) shows a furnished plan.

Attic (v1): 2/4, 2/5, 2/2 bedrooms with 160 cm beds on the partition walls (high side), built-in wardrobes where headroom ≥ 2.2 m, low dressers under the slopes, bedside table lamps; 2/3 walk-in shelving; 2/6 freestanding tub under the roof windows, walk-in shower, double vanity + mirror strip, wall-hung WC; 2/7 washer/dryer column + counter; 2/8 gym (mat, treadmill, bench, dumbbell rack). Ceiling lamps re-centred on each room's free floor.
