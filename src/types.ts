// Data produced by tools/build_house.py (public/houses/<id>/house.json).
// Plan coordinates: x → right, y → down the page. In three.js: X = x, Z = y, Y = height.

export type Pt = [number, number];
export type Rect = [number, number, number, number]; // x0, y0, x1, y1
export type Plane = [number, number, number]; // h = a*x + b*y + c

export interface PolyJ { outer: Pt[]; holes: Pt[][] }
export interface WallJ extends PolyJ { z0: number; z1: number }

export interface RoomLabel { id: string; name: string; area: number; at: Pt }
export interface RoomJ extends PolyJ {
  ids: string[];
  labels: RoomLabel[];
  floorZ: number;
  ceilZ: number | null;
  slabBottomZ: number | null;
  floor: PolyJ[];
  ceil: PolyJ[];
}

export interface LevelJ {
  id: string;
  name: string;
  floorZ: number;
  wallZ: [number, number];
  walls: WallJ[];
  rooms: RoomJ[];
  footprint: PolyJ;
  overlay: { img: string; rect: Rect };
  floors?: { z: number; polys: PolyJ[] }[];
  doorStrips?: { z: number; rect: Rect }[];
}

export type OpeningKind = 'window' | 'hs' | 'balcony' | 'door' | 'extdoor' | 'entrance' | 'gate';
export interface OpeningJ {
  id: string;
  level: string;
  kind: OpeningKind;
  rect: Rect;
  sill: number;
  head: number;
  /** along-wall range [from, to] closed with full-height masonry (the built opening is narrower than the plan opening) */
  infill?: [number, number];
  frame?: 'caramel' | 'black' | 'cherry';
  panes?: number;
  span?: [number, number];
  noWindowBoard?: boolean;
  catalog?: string;
  juliet?: { opening: number; extend: number; dxf?: string; dxfNote?: string };
  garage?: { sections: number; variants: { name: string; color: string; ribs: number; wood: boolean }[] };
  door?: { model?: string; design?: string; color: string; colorName?: string; leaf: [number, number]; hinge: 'start' | 'end'; swing?: 'in' | 'out'; sidelight?: [number, number];
    /** current state on site: temporary OSB door (leaf + fixed OSB panel instead of the sidelight); the model above is the planned door */
    temporary?: { leaf: [number, number]; hinge: 'start' | 'end'; swing?: 'in' | 'out' } };
}

export interface StairsJ {
  x0: number; y0: number; y1: number;
  tread: number; rise: number; treads: number;
  landing: { rect: Rect; z: number };
  topStep: { rect: Rect; z: number };
  void: { rect: Rect };
  undersideZ?: number;             // underside of the landing / top step (collision)
  wallsUnder?: { rect: Rect }[];   // walls below the flight (from the plan, missing in the generated walls)
  railings: [Pt, Pt][];
}

export interface RoofJ {
  k: number;
  thickness: number;
  parts: { name: string; rect: Rect; wallRect?: Rect; wallClip?: Rect; planes: Plane[] }[];
  faces: (PolyJ & { plane: Plane })[];
  items: { id: string; kind: 'window' | 'hatch'; center: Pt; w: number; l: number; rect: Rect; plane: Plane }[];
  rafter: { width: number; depth: number; spacing: number };
  rafters: { p: [number, number, number, number]; plane: Plane }[];
  hips: { p: [number, number, number, number]; planes: Plane[] }[];
  ties: { p: [number, number, number, number]; z: number; name: string }[];
  steps: { p: [number, number, number, number]; lo: [number, number]; hi: [number, number] }[];
  flashing?: { p: [number, number, number, number]; plane: Plane }[];
  tie: { board?: number; depth?: number };
}

export type Spans = Partial<Record<'left' | 'bay' | 'right', [number, number]>>;
/** Camera, minimap and navigation settings of one house. Everything is optional (defaults come from the footprint). */
export interface ViewJ {
  center?: Pt;
  mapBounds?: Rect;
  viewpoints?: { x: number; y: number; yaw: number; short: string; name: string }[];
  finishNote?: string;
}
/** As-built / facade geometry that the plans do not give. A house without a key simply does not get that feature. */
export interface DetailsJ {
  /** the house's own facade designs; replaces the built-in list */
  designs?: import('./facade').FacadeStyle[];
  facadeSpans?: { front?: Spans; back?: Spans };
  clinker?: { label: string; boxes: { box: Rect; z: [number, number] }[] };
  entrance?: { facadeY: number; piers: [number, number]; atticFoam?: { x: [number, number]; z: [number, number] } };
  gutters?: { maxEaveZ?: number; downpipes?: { name: string; outlet: Pt; wall: Pt; z: number; floor?: number }[] };
}

/** Folding loft ladder: ceiling opening `rect`, hinged on one of its short sides; `run` = floor distance from the hinge to the ladder's foot. */
export interface LoftHatchJ { rect: Rect; hinge: 'x0' | 'x1' | 'y0' | 'y1'; floorZ: number; ceilZ: number; run: number; boxHeight: number; label?: string;
  /** boards on the collar ties you arrive on; `hole` = the part left open above the ladder. Without it the ladder cannot be climbed. */
  deck?: { rect: Rect; hole: Rect; z: number } }

export interface HouseJ {
  loftHatch?: LoftHatchJ | null;
  name: string;
  subtitle?: string;
  view: ViewJ;
  details: DetailsJ;
  levels: LevelJ[];
  openings: OpeningJ[];
  stairs?: StairsJ | null;           // none in a single-storey house
  roof: RoofJ;
  outside: { groundZ: number; terraces: { name: string; rect: Rect; z: number; material?: 'sand' | 'gravel' }[] };
  spawn: { x: number; y: number; yawDeg: number };
  chimney?: { rect: Rect; top: number; walkway?: Rect };
  beams?: { id: string; level: string; rect: Rect; bottom: number; top: number }[];
  julietColor?: string;
  soffits?: PolyJ[];
  site?: { lat: number; lon: number; planDownBearingDeg: number };
  furniture?: { type: string; rect?: Rect; at?: Pt; rot?: number; h?: number; z?: number; axis?: 'x' | 'y'; open?: boolean; head?: 'x0' | 'x1' | 'y0' | 'y1'; wall?: 'x0' | 'x1' | 'y0' | 'y1'; monitor?: boolean; sinks?: number; sink?: Pt; hob?: Pt; hood?: boolean; fridge?: boolean; tv?: boolean; front?: 'x0' | 'x1' | 'y0' | 'y1'; builtin?: boolean; slant?: boolean; corner?: 'x0y0' | 'x1y0' | 'x0y1' | 'x1y1'; fill?: 'books' | 'clothes' | 'none'; chaise?: 'x0' | 'x1'; wardrobeWidth?: number }[];
  hvac?: { type: 'cassette'; level: string; at: Pt; panel: number; body: [number, number]; model?: string }[];
  lighting?: { id: string; level: string; floorZ: number; ceilZ: number | null; area: number; center: Pt;
    lamps?: Pt[]; downlights?: Pt[]; battens?: [number, number, number, number][]; cove: Pt[][];
    surfaceSpots?: Pt[]; spotCluster?: { at: Pt; angles: number[]; tilt?: number }[]; lampRadius?: number; clusterPendants?: { at: Pt; drops: number[] }[]; glassPendants?: { at: Pt; drop: number; r?: number }[]; glassBar?: { at: Pt; len: number; axis?: 'x' | 'y'; spacing: number; drops: number[]; r?: number }[]; tubeSpotsAt?: Pt[]; adjustableAt?: [number, number, number?][]; pendants?: Pt[]; pendantDrop?: number; pendantBottom?: number; pendantTopZ?: number; tableLamps?: [number, number, number, number?][]; wallLamps?: [number, number, number, number, string?, string?][]; pendantStyle?: 'cone' | 'orb'; pendantRadius?: number; pendantPower?: number; barLamps?: { at: Pt; len: number; axis?: 'x' | 'y' }[]; strips?: { from: [number, number, number]; to: [number, number, number]; layer?: string; power?: number; lightOff?: [number, number, number] }[]; cct?: number; gain?: number; floorLamps?: Pt[]; lowLights?: [number, number, number][]; linearPendant?: { from: Pt; to: Pt; bottom: number }; beamStrip?: string; stairLights?: boolean; wallStrip?: [number, number, number, number, number] }[];
  atticFinish?: { flattenBays?: string[]; ceilingHeight: number; wallFills?: { room: string; axis: 'x' | 'y'; c: number; n: 1 | -1; poly: [number, number][] }[]; beamTunnel?: { beam: number; yWall: number; xRange?: [number, number] }; risingCeiling?: Record<string, { plane: [number, number, number]; seed: [number, number] }>; woolBetween: number; woolUnder: number; board: number; woolFlat: number;
    rooms: { ids: string[]; ceil: number; slopes: (PolyJ & { plane: Plane })[]; flats: PolyJ[] }[];
    steps?: { p: [number, number, number, number]; lo: [number, number]; hi: [number, number] }[] };
  steel?: { color: string; posts: { id: string; at: Pt; size: number; base: number }[]; beams: { id: string; from: [number, number, number]; to: [number, number, number]; w: number; h: number }[];
    roofBeams?: { id: string; p: [number, number, number, number]; planes: Plane[]; width: number; rise: number }[] };
  timberPosts?: { posts: { id: string; at: Pt; size: number; base: number; head?: { length: number; w: number; h: number; axis: 'x' | 'y' } }[] };
}
