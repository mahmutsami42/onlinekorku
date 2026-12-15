// ONE shared map definition: terrain, walls, colliders, rooms, doors, stairs, props, hiding spots,
// passages, exits, spawn/item points, trap-forbidden zones and layers. Used by client rendering,
// server collision/rules, bots and the validator tests.
import { LEVEL_Y } from './constants';
import { makeRng } from './rng';
import { FLATS, HOUSE, LAKE, roadDist, streamX, terrainHeight, type Surface } from './terrain';

export const Lmask = (...lv: number[]) => lv.reduce((m, l) => m | (1 << l), 0);
export const WALL_T = 0.3;

export interface Collider { x0: number; z0: number; x1: number; z1: number; lv: number; door?: string; sight: boolean }
export interface Opening { a: number; b: number; kind: 'd' | 'o' | 'w' | 'g'; id?: string; noisy?: boolean; locked?: boolean }
export interface WallSeg {
  level: number; axis: 'x' | 'z'; c: number; a: number; b: number; h: number; ext: boolean;
  tint: string; openings: Opening[]; style: 'house' | 'barn' | 'shed' | 'ruin' | 'fence' | 'cabin' | 'gas' | 'knee';
}
export interface Door { id: string; level: number; x: number; z: number; axis: 'x' | 'z'; w: number; noisy: boolean; locked: boolean; kind: 'door' | 'front' | 'garage' }
export interface Room { id: string; level: number; x0: number; z0: number; x1: number; z1: number; floor: Surface; tint: string }
export interface Stair { id: string; x0: number; x1: number; z0: number; z1: number; axis: 'x' | 'z'; s: number; e: number; lvA: number; lvB: number }
export interface Prop {
  type: string; level: number; x: number; z: number; w: number; d: number; h: number;
  face?: 'N' | 'S' | 'E' | 'W'; collide: boolean; color?: string; id?: string; y?: number;
}
export interface HideSpot { id: string; kind: string; level: number; cx: number; cz: number; sx: number; sz: number; stand: { x: number; z: number }; face: 'N' | 'S' | 'E' | 'W' }
export interface Passage { id: string; kind: 'crawl' | 'chute' | 'bookshelf'; a: Pt; b: Pt; oneWay: boolean; dur: number }
export interface Pt { x: number; z: number; level: number }
export interface SpawnPt extends Pt { zone: string }
export interface Structure { id: string; kind: string; x: number; z: number; w: number; d: number; roof: 'gable' | 'flat' | 'none'; ridge: 'x' | 'z'; h: number }

export const GROUND_W = 2.95;
export const STAIRS: Stair[] = [
  { id: 'main', x0: 0.5, x1: 3, z0: 5, z1: 11, axis: 'z', s: 11, e: 5, lvA: 1, lvB: 2 },
  { id: 'service', x0: -12, x1: -9.5, z0: -10.5, z1: -5.5, axis: 'z', s: -5.5, e: -10.5, lvA: 1, lvB: 2 },
  { id: 'attic', x0: -2, x1: 0, z0: -9, z1: -4, axis: 'z', s: -9, e: -4, lvA: 2, lvB: 3 },
  { id: 'basement', x0: -3, x1: 2, z0: -12, z1: -10, axis: 'x', s: -3, e: 2, lvA: 1, lvB: 0 },
];

const walls: WallSeg[] = [];
const doors: Door[] = [];
let doorN = 0;
function W(level: number, axis: 'x' | 'z', c: number, a: number, b: number, openings: [number, number, Opening['kind'], string?, ('n' | 'l')?][] = [], o: Partial<WallSeg> = {}) {
  const ops: Opening[] = openings.map(([oa, ob, kind, id, fl]) => ({
    a: oa, b: ob, kind, id: kind === 'd' || kind === 'g' ? id ?? `d${doorN++}` : undefined, noisy: fl === 'n', locked: fl === 'l',
  }));
  const seg: WallSeg = {
    level, axis, c, a, b, h: GROUND_W, ext: false, tint: '#d8c3a0', openings: ops, style: 'house', ...o,
  };
  walls.push(seg);
  for (const op of ops) {
    if (op.kind !== 'd' && op.kind !== 'g') continue;
    const mid = (op.a + op.b) / 2;
    doors.push({
      id: op.id!, level, axis, w: op.b - op.a, x: axis === 'x' ? mid : c, z: axis === 'x' ? c : mid,
      noisy: !!op.noisy, locked: op.id === 'front' || op.kind === 'g', kind: op.id === 'front' ? 'front' : op.kind === 'g' ? 'garage' : 'door',
    });
  }
}

const EXT = { ext: true, tint: '#b88a58' };
// ---------------- Basement (level 0) ----------------
const BT = '#b9b3a8';
W(0, 'x', -12.5, -15, 15, [], { ...EXT, tint: '#8f8a80' });
W(0, 'x', 12.5, -15, 15, [], { ...EXT, tint: '#8f8a80' });
W(0, 'z', -15, -12.5, 12.5, [], { ...EXT, tint: '#8f8a80' });
W(0, 'z', 15, -12.5, 12.5, [], { ...EXT, tint: '#8f8a80' });
W(0, 'z', -5, -12.5, 12.5, [[-8, -6, 'd', 'b-workshop'], [6, 8, 'd', 'b-cellar']], { tint: BT });
W(0, 'z', 5, -12.5, 12.5, [[-9, -7, 'd', 'b-boiler'], [2, 4.5, 'o'], [8, 10, 'd', 'b-storage']], { tint: BT });
W(0, 'x', 3, -15, -5, [], { tint: BT });
W(0, 'x', -4, 5, 15, [[6.5, 8.5, 'd', 'b-boiler2']], { tint: BT });
// ---------------- Ground floor (level 1) ----------------
W(1, 'x', -12.5, -15, 15, [[3, 4.5, 'd', 'back', 'n'], [-13, -11, 'w'], [7, 9, 'w']], EXT);
W(1, 'x', 12.5, -15, 15, [[-1, 1, 'd', 'front'], [8, 13, 'g', 'garage'], [-13.5, -11.5, 'w'], [-8.5, -6.5, 'w'], [2.5, 4, 'w']], EXT);
W(1, 'z', -15, -12.5, 12.5, [[-2, 0, 'w'], [-9.5, -7.5, 'w'], [6, 8, 'w']], EXT);
W(1, 'z', 15, -12.5, 12.5, [[-2, 0.5, 'w'], [-10, -8, 'w'], [8, 10, 'w']], EXT);
W(1, 'z', -5, -12.5, 12.5, [[6, 8, 'd', 'g-living'], [0, 2, 'd', 'g-study'], [-9, -7, 'd', 'g-laundry', 'n']], { tint: '#cfb98a' });
W(1, 'z', 5, -12.5, 12.5, [[7, 9, 'd', 'g-garage'], [-0.5, 1.5, 'o'], [-9, -7, 'd', 'g-kitchen']], { tint: '#d6c6a2' });
W(1, 'x', 3, -15, -5, [[-11, -9, 'd', 'g-study2']], { tint: '#c4ae7e' });
W(1, 'x', -4, -15, -5, [[-14, -12, 'd', 'g-study3']], { tint: '#b9c2a6' });
W(1, 'x', 3, 5, 15, [[6, 8, 'd', 'g-dining']], { tint: '#d6c6a2' });
W(1, 'x', -4, 5, 15, [[7, 9, 'd', 'g-kitchen2']], { tint: '#cbd9b8' });
W(1, 'z', 11, -12.5, -4, [[-8, -6.5, 'd', 'g-pantry']], { tint: '#cbd9b8' });
W(1, 'x', -4, -5, 5, [[-1.5, 1.5, 'o']], { tint: '#d8c3a0' });
// ---------------- Upper floor (level 2) ----------------
const UT = '#a9bfc9';
W(2, 'x', -12.5, -15, 15, [[-13, -11, 'w'], [7, 9, 'w']], EXT);
W(2, 'x', 12.5, -15, 15, [[-13.5, -11.5, 'w'], [-8.5, -6.5, 'w'], [-1, 1, 'w'], [7, 9, 'w'], [11, 13, 'w']], EXT);
W(2, 'z', -15, -12.5, 12.5, [[-9.5, -7.5, 'w'], [-2, 0, 'w'], [6, 8, 'w']], EXT);
W(2, 'z', 15, -12.5, 12.5, [[-10, -8, 'w'], [-2, 0, 'w'], [8, 10, 'w']], EXT);
W(2, 'z', -5, -12.5, 12.5, [[6, 8, 'd', 'u-bed1'], [0, 2, 'd', 'u-bed2'], [-9, -7, 'd', 'u-bath']], { tint: UT });
W(2, 'z', 5, -12.5, 12.5, [[6, 8, 'd', 'u-bed3'], [-9, -7, 'd', 'u-laundry', 'n']], { tint: '#d3b9bd' });
W(2, 'x', 3, -15, -5, [], { tint: UT });
W(2, 'x', -4, -15, -5, [], { tint: '#cfe0cf' });
W(2, 'x', -4, 5, 15, [], { tint: '#d3b9bd' });
// ---------------- Attic knee walls (level 3) ----------------
W(3, 'x', -11, -9, 9, [], { h: 1.1, tint: '#a58b66', style: 'knee' });
W(3, 'x', 9, -9, 9, [], { h: 1.1, tint: '#a58b66', style: 'knee' });
W(3, 'z', -9, -11, 9, [], { h: 1.1, tint: '#a58b66', style: 'knee' });
W(3, 'z', 9, -11, 9, [], { h: 1.1, tint: '#a58b66', style: 'knee' });

// ---------------- Outdoor structures (level 1) ----------------
const structures: Structure[] = [];
function building(id: string, kind: string, x0: number, z0: number, x1: number, z1: number, style: WallSeg['style'], h: number, tint: string,
  ops: { N?: [number, number, Opening['kind'], string?][]; S?: [number, number, Opening['kind'], string?][]; E?: [number, number, Opening['kind'], string?][]; W?: [number, number, Opening['kind'], string?][] },
  roof: Structure['roof']) {
  const o = { style, h, tint, ext: true };
  W(1, 'x', z0, x0, x1, ops.N ?? [], o);
  W(1, 'x', z1, x0, x1, ops.S ?? [], o);
  W(1, 'z', x0, z0, z1, ops.W ?? [], o);
  W(1, 'z', x1, z0, z1, ops.E ?? [], o);
  structures.push({ id, kind, x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, roof, ridge: x1 - x0 > z1 - z0 ? 'x' : 'z', h });
}
building('shed', 'shed', -33, 15, -27, 20, 'shed', 2.6, '#8a6a48', { S: [[-31, -29, 'd', 's-shed']], N: [[-31.5, -30, 'w']] }, 'gable');
building('barn', 'barn', 38, -53, 52, -43, 'barn', 5.2, '#a8452f', { S: [[43, 47, 'd', 's-barn']], N: [[43, 47, 'd', 's-barn2']], E: [[-49, -47, 'w']] }, 'gable');
building('chapel', 'chapel', -61, -50, -52, -40, 'ruin', 3.6, '#b8b1a0', { S: [[-58, -55, 'o']], N: [[-59, -54, 'o']], W: [[-47, -44, 'o']], E: [[-47, -45, 'o']] }, 'none');
building('gas', 'gas', 24, 70, 36, 77, 'gas', 3.2, '#b9bfb4', { N: [[28, 31, 'd', 's-gas']], W: [[72, 75, 'o']], E: [[72, 74, 'w']] }, 'flat');
building('cabin', 'cabin', -91, -84, -86, -79, 'cabin', 2.6, '#9a7650', { E: [[-83, -81, 'd', 's-cabin']], S: [[-90, -88, 'w']] }, 'gable');
structures.push({ id: 'windmill', kind: 'windmill', x: 78, z: -22, w: 5, d: 5, roof: 'none', ridge: 'x', h: 11 });
structures.push({ id: 'gazebo', kind: 'dock', x: -50, z: 56, w: 16, d: 3, roof: 'none', ridge: 'x', h: 0 });

// Garden fence (low, with several gaps => multiple routes)
const FENCE = { h: 1.1, style: 'fence' as const, tint: '#d8d2c0' };
W(1, 'x', 34, -38, 38, [[-5, 5, 'o'], [18, 23, 'o'], [-24, -19, 'o']], FENCE);
W(1, 'x', -30, -38, 38, [[-5, 5, 'o'], [20, 25, 'o'], [-22, -17, 'o']], FENCE);
W(1, 'z', -38, -30, 34, [[-4, 4, 'o'], [14, 19, 'o'], [-24, -18, 'o']], FENCE);
W(1, 'z', 38, -30, 34, [[-5, 3, 'o'], [-24, -18, 'o'], [18, 24, 'o']], FENCE);

// ---------------- Rooms ----------------
const R = (id: string, level: number, x0: number, z0: number, x1: number, z1: number, floor: Surface, tint = '#d8c3a0'): Room => ({ id, level, x0, z0, x1, z1, floor, tint });
export const ROOMS: Room[] = [
  R('hall', 1, -5, -4, 5, 12.5, 'wood'), R('living', 1, -15, 3, -5, 12.5, 'carpet', '#c9a86a'), R('study', 1, -15, -4, -5, 3, 'wood'),
  R('laundry', 1, -15, -12.5, -5, -4, 'tile'), R('servis', 1, -5, -12.5, 5, -4, 'wood'), R('dining', 1, 5, -4, 15, 3, 'wood'),
  R('kitchen', 1, 5, -12.5, 11, -4, 'tile'), R('pantry', 1, 11, -12.5, 15, -4, 'tile'), R('garage', 1, 5, 3, 15, 12.5, 'concrete'),
  R('upper_hall', 2, -5, -12.5, 5, 12.5, 'wood'), R('bed1', 2, -15, 3, -5, 12.5, 'carpet', '#9fb7c4'), R('bed2', 2, -15, -4, -5, 3, 'carpet', '#9fb7c4'),
  R('bath', 2, -15, -12.5, -5, -4, 'tile'), R('bed3', 2, 5, -4, 15, 12.5, 'carpet', '#d3b9bd'), R('ulaundry', 2, 5, -12.5, 15, -4, 'tile'),
  R('attic', 3, -9, -11, 9, 9, 'wood'),
  R('b_corridor', 0, -5, -12.5, 5, 12.5, 'concrete'), R('workshop', 0, -15, -12.5, -5, 3, 'concrete'), R('cellar', 0, -15, 3, -5, 12.5, 'concrete'),
  R('boiler', 0, 5, -12.5, 15, -4, 'metal'), R('storage', 0, 5, -4, 15, 12.5, 'concrete'),
];
export const roomAt = (level: number, x: number, z: number): Room | null => {
  for (const r of ROOMS) if (r.level === level && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return r;
  return null;
};
export const inHouse = (x: number, z: number) => x > HOUSE.x0 && x < HOUSE.x1 && z > HOUSE.z0 && z < HOUSE.z1;

// ---------------- Props & hiding spots ----------------
const props: Prop[] = [];
function P(type: string, level: number, x: number, z: number, w: number, d: number, h: number, opt: Partial<Prop> = {}) {
  props.push({ type, level, x, z, w, d, h, collide: true, ...opt });
}
const N = { collide: false };
// Hall
P('rug', 1, 0, 7, 4.5, 5, 0.03, N); P('table', 1, -4.3, 4.6, 0.8, 1.8, 0.85, { face: 'E' }); P('lamp', 1, -4.4, 6.2, 0.4, 0.4, 1.5, N);
P('painting', 1, -4.8, 10, 0.1, 1.4, 1.0, { collide: false, face: 'E', y: 1.5 }); P('plant', 1, 4.3, 12, 0.7, 0.7, 1.2);
// Living
P('sofa', 1, -13.4, 7, 1.0, 3.0, 0.9, { face: 'E', color: '#a84f3d' }); P('table', 1, -10, 7.5, 1.6, 1.0, 0.45); P('rug', 1, -10, 8, 5, 4, 0.03, { collide: false, color: '#6a4a3a' });
P('shelf', 1, -9, 3.5, 3.2, 0.5, 1.9, { face: 'S' }); P('lamp', 1, -14, 11.5, 0.4, 0.4, 1.6, N); P('armchair', 1, -7, 11, 1.1, 1.1, 0.9, { face: 'W', color: '#587a5a' });
P('painting', 1, -14.8, 4.5, 0.1, 1.2, 0.9, { collide: false, face: 'E', y: 1.6 });
// Study
P('shelf', 1, -9, -3.6, 4.5, 0.5, 2.2, { face: 'S' }); P('desk', 1, -9, -0.5, 2.0, 1.0, 0.8, { face: 'S' }); P('chair', 1, -9, 0.8, 0.6, 0.6, 0.9);
P('shelf', 1, -14.6, -3, 0.5, 2.2, 2.2, { face: 'E' }); P('shelf', 1, -14.6, 1.8, 0.5, 2.2, 2.2, { face: 'E' }); P('globe', 1, -6.2, -2.8, 0.7, 0.7, 1.1);
P('shelf', 1, -14.6, -0.6, 0.5, 1.2, 2.2, { face: 'E', id: 'bookshelf-study', color: '#6a4a2a' });
// Laundry
P('washer', 1, -14.3, -5.8, 1.0, 1.1, 1.0, { face: 'E' }); P('washer', 1, -14.3, -7.0, 1.0, 1.1, 1.0, { face: 'E' }); P('sink', 1, -14.3, -9.5, 0.9, 1.5, 0.9, { face: 'E' });
P('shelf', 1, -8, -12.1, 3.2, 0.5, 2, { face: 'S' }); P('crate', 1, -6.3, -5.2, 0.9, 0.9, 0.7);
// Servis
P('cabinet', 1, -4.4, -11.4, 1.0, 1.4, 1.8, { face: 'E' }); P('crate', 1, 4.2, -5.0, 0.9, 0.9, 0.8); P('barrel', 1, 4.3, -6.1, 0.7, 0.7, 0.9);
// Dining
P('table', 1, 10, -0.5, 4.0, 1.4, 0.8, { face: 'S' });
for (const cx of [8.4, 9.8, 11.2]) { P('chair', 1, cx, -1.7, 0.5, 0.5, 0.9); P('chair', 1, cx, 0.7, 0.5, 0.5, 0.9); }
P('cabinet', 1, 14.4, 1.9, 0.7, 2.0, 1.8, { face: 'W' }); P('lamp', 1, 14.5, -3.4, 0.4, 0.4, 1.6, N); P('rug', 1, 10, -0.5, 5, 3, 0.03, { collide: false, color: '#5a3a46' });
// Kitchen
P('counter', 1, 8.2, -12.1, 4.0, 0.7, 0.95, { face: 'S' }); P('stove', 1, 10.3, -12.1, 1.0, 0.7, 0.95, { face: 'S' }); P('counter', 1, 8, -8.2, 2.4, 1.0, 0.95, { face: 'S' });
P('fridge', 1, 5.7, -12.0, 0.9, 0.9, 1.9, { face: 'S' }); P('table', 1, 8.5, -5.4, 0.9, 0.9, 0.8);
// Pantry
P('shelf', 1, 14.6, -9.5, 0.5, 3.4, 2.0, { face: 'W' }); P('shelf', 1, 13.2, -12.1, 3.0, 0.5, 2.0, { face: 'S' }); P('crate', 1, 11.9, -11.4, 0.8, 0.8, 0.7);
P('hatch', 1, 14, -5.6, 1.0, 1.0, 0.05, { collide: false });
// Garage + car
P('car', 1, 10.5, 7.4, 2.0, 4.6, 1.4, { id: 'car', color: '#3d7ea6' }); P('workbench', 1, 14.5, 10, 0.8, 3.0, 1.0, { face: 'W' });
P('shelf', 1, 6.2, 12.1, 1.8, 0.5, 2, { face: 'S' }); P('crate', 1, 14, 4.2, 1.0, 1.0, 0.8); P('barrel', 1, 6.2, 4.2, 0.7, 0.7, 0.9);
// Upper hall
P('rug', 2, -1, 0, 3, 8, 0.03, { collide: false, color: '#7a4a52' }); P('table', 2, -4.4, 10.5, 0.8, 1.6, 0.85, { face: 'E' }); P('painting', 2, -4.8, 3.6, 0.1, 1.2, 0.9, { collide: false, face: 'E', y: 1.7 });
P('plant', 2, 4.3, 12, 0.7, 0.7, 1.2); P('lamp', 2, 4.4, -2.5, 0.4, 0.4, 1.5, N);
P('shelf', 2, -3.5, -12.1, 2.0, 0.5, 2.2, { face: 'S', id: 'bookshelf-upper', color: '#6a4a2a' });
// Bed1
P('bed', 2, -12, 10.8, 2.0, 1.7, 0.6, { face: 'E', color: '#c88a8a' }); P('table', 2, -14, 8.6, 0.6, 0.6, 0.6); P('lamp', 2, -14, 8.6, 0.3, 0.3, 1.1, N); P('rug', 2, -10, 7, 3, 2.5, 0.03, { collide: false, color: '#6a7a9a' });
// Bed2
P('bed', 2, -11, -2.3, 2.0, 1.7, 0.6, { face: 'W', color: '#8fb0a0' }); P('desk', 2, -7, 1.8, 1.6, 0.8, 0.8, { face: 'S' }); P('shelf', 2, -9, -3.6, 3, 0.5, 1.8, { face: 'S' });
// Bed3
P('bed', 2, 11, -1.5, 2.2, 2.0, 0.6, { face: 'W', color: '#b9a0d0' }); P('table', 2, 13.5, 3, 0.6, 0.6, 0.6); P('rug', 2, 10, 6, 4, 3, 0.03, { collide: false, color: '#8a5a62' }); P('sofa', 2, 8, 11.2, 2.5, 1.0, 0.8, { face: 'N', color: '#7a6a9a' });
// Bath
P('tub', 2, -13.3, -10.5, 1.0, 2.0, 0.6, { face: 'E' }); P('sink', 2, -7.5, -12, 1.2, 0.6, 0.9, { face: 'S' }); P('toilet', 2, -6.2, -5, 0.6, 0.7, 0.7, { face: 'W' });
// Upper laundry
P('basket', 2, 7, -11, 1.0, 1.0, 0.7); P('washer', 2, 8.5, -12, 1.0, 0.8, 1, { face: 'S' }); P('chute', 2, 13, -6.2, 1.0, 1.0, 0.1, { collide: false, id: 'chute-hatch' });
P('shelf', 2, 11, -12.1, 3, 0.5, 2.0, { face: 'S' });
// Attic
P('crate', 3, -7, -9, 1.0, 1.0, 0.8); P('crate', 3, -7.8, -7.7, 0.8, 0.8, 0.7); P('rug', 3, 3, 0, 4, 4, 0.03, { collide: false, color: '#7a5a48' }); P('lamp', 3, 5, 4, 0.3, 0.3, 1.2, N);
P('mannequin', 3, -6, 6, 0.6, 0.6, 1.7); P('crate', 3, 6.5, -8.5, 1.1, 1.1, 0.9);
// Basement
P('divider', 0, 0, 0, 2.0, 12, 1.4, { color: '#8a7f70' }); P('shelf', 0, -4.6, -10.8, 0.5, 3.4, 2.0, { face: 'E' }); P('shelf', 0, 4.6, 6, 0.5, 3, 2.0, { face: 'W' });
P('workbench', 0, -9, -11.3, 4, 1.0, 1.0, { face: 'S' }); P('toolrack', 0, -14.6, -4, 0.3, 4, 1.5, { collide: false, face: 'E' }); P('crate', 0, -8, -2, 1.0, 1.0, 0.8); P('barrel', 0, -13.5, -10.5, 0.8, 0.8, 1.0);
P('shelf', 0, -9, 12.1, 6, 0.5, 2.0, { face: 'S' }); P('barrel', 0, -7, 9, 0.8, 0.8, 1.0); P('barrel', 0, -7.9, 9.8, 0.8, 0.8, 1.0);
P('boiler', 0, 12.5, -10, 2.2, 2.2, 2.2, { color: '#6b6f73' }); P('pipe', 0, 8, -12.2, 5, 0.4, 0.4, { collide: false, y: 2.2 }); P('crate', 0, 7, -7, 1.0, 1.0, 0.8);
P('shelf', 0, 14.6, -1, 0.5, 4, 2.0, { face: 'W' }); P('crate', 0, 9, 2, 1.4, 1.0, 0.9); P('crate', 0, 11, 9, 1.0, 1.0, 0.8);
P('hatch', 0, 14, -3, 1.0, 1.0, 0.05, { collide: false });
// Outdoor props (garden / POIs)
P('tent', 1, -36, -66, 3.0, 2.4, 1.6, { color: '#d46a3a' }); P('tent', 1, -29, -68, 3.0, 2.4, 1.6, { color: '#3a8ad4' }); P('firepit', 1, -32, -74, 1.4, 1.4, 0.3);
P('pump', 1, 27, 66, 0.8, 0.8, 1.4); P('pump', 1, 32, 66, 0.8, 0.8, 1.4); P('hay', 1, 41, -51, 1.4, 1.4, 1.1); P('hay', 1, 49, -45, 1.4, 1.4, 1.1);
P('crate', 1, -29, 17, 0.9, 0.9, 0.8); P('crate', 1, 2.5, 18, 1.0, 1.0, 0.8); P('bench', 1, -6, 18, 2.0, 0.6, 0.5); P('bench', 1, 6, 18, 2.0, 0.6, 0.5);
P('well', 1, -18, 22, 1.6, 1.6, 1.0); P('woodpile', 1, 20, -17, 2.2, 1.0, 1.0); P('gravestone', 1, -58, -46, 0.5, 0.2, 1); P('gravestone', 1, -56, -46, 0.5, 0.2, 0.8);
P('truck', 1, 18, 72, 2.2, 5.0, 1.8, { color: '#7a4a3a' });

// Hiding spots (auto-add a collider prop)
export const HIDES: HideSpot[] = [];
function H(id: string, kind: string, level: number, cx: number, cz: number, sx: number, sz: number, face: HideSpot['face'], color?: string) {
  const half = face === 'E' || face === 'W' ? sx / 2 : sz / 2;
  const sd = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }[face];
  const stand = { x: cx + sd[0] * (half + 0.9), z: cz + sd[1] * (half + 0.9) };
  HIDES.push({ id, kind, level, cx, cz, sx, sz, stand, face });
  P(kind, level, cx, cz, sx, sz, kind === 'bed' ? 0.6 : kind === 'crate' ? 1.4 : 2.1, { face, color, id });
}
H('h-living', 'wardrobe', 1, -14.5, 10.6, 0.9, 1.8, 'E', '#7a5230');
H('h-kitchen', 'cabinet', 1, 5.5, -5.7, 0.9, 1.6, 'E', '#8a6a3a');
H('h-bed1', 'bed', 2, -12, 10.8, 2.0, 1.7, 'N', '#c88a8a');
H('h-bed1w', 'wardrobe', 2, -14.5, 4.9, 0.9, 1.8, 'E', '#6a4a2a');
H('h-bed2', 'bed', 2, -11, -2.3, 2.0, 1.7, 'S', '#8fb0a0');
H('h-bed2w', 'wardrobe', 2, -14.5, -0.9, 0.9, 1.8, 'E', '#7a5230');
H('h-bed3', 'bed', 2, 11, -1.5, 2.2, 2.0, 'S', '#b9a0d0');
H('h-bed3w', 'wardrobe', 2, 14.5, 9.2, 0.9, 1.8, 'W', '#6a4a2a');
H('h-ulaundry', 'cabinet', 2, 14.6, -10.5, 0.8, 1.6, 'W', '#8a6a3a');
H('h-attic', 'trunk', 3, 8.1, 5, 0.8, 1.6, 'W', '#5a3a22');
H('h-cellar', 'crate', 0, -14, 10, 1.4, 1.4, 'E', '#8a6a3a');
H('h-storage', 'wardrobe', 0, 14.5, 8, 0.9, 1.8, 'W', '#6a4a2a');
H('h-shed', 'locker', 1, -32.5, 16.8, 0.8, 1.2, 'E', '#5a6a5a');
H('h-barn', 'hay', 1, 50, -51, 1.6, 1.6, 'W', '#c9a64a');
export const HIDE_RADIUS = 1.8;

// ---------------- Passages (survivor-only) ----------------
export const PASSAGES: Passage[] = [
  { id: 'crawl', kind: 'crawl', a: { x: 13.8, z: -5.0, level: 1 }, b: { x: 13.8, z: -2.4, level: 0 }, oneWay: false, dur: 2.5 },
  { id: 'chute', kind: 'chute', a: { x: 12.2, z: -6.2, level: 2 }, b: { x: 9.5, z: -9.5, level: 0 }, oneWay: true, dur: 1.5 },
  { id: 'bookshelf', kind: 'bookshelf', a: { x: -13.5, z: -0.6, level: 1 }, b: { x: -3.5, z: -10.8, level: 2 }, oneWay: false, dur: 2.0 },
];

// ---------------- Exits ----------------
export const EXITS = {
  front: { id: 'front', x: 0, z: 14.5, level: 1, r: 1.6, door: 'front' },
  car: { id: 'car', x: 10.5, z: 7.4, level: 1, r: CAR_R() },
};
function CAR_R() { return 3.2; }
export const CAR_POS = { x: 10.5, z: 7.4 };
export const FRONT_DOOR_POS = { x: 0, z: 12.5 };
export const HUNTER_SPAWNS: Pt[] = [{ x: -2.6, z: 8.5, level: 1 }, { x: -2.6, z: 5.8, level: 1 }];

// ---------------- Spawn and item points (snapped to nav nodes at world build) ----------------
const S = (zone: string, level: number, x: number, z: number): SpawnPt => ({ zone, level, x, z });
export const SURVIVOR_SPAWNS: SpawnPt[] = [
  S('bed1', 2, -9, 6), S('bed2', 2, -7.5, 0), S('bed3', 2, 8.5, 4), S('bath', 2, -8.5, -9), S('ulaundry', 2, 9, -8),
  S('workshop', 0, -10, -6), S('cellar', 0, -10, 7), S('boiler', 0, 9.5, -7.5), S('storage', 0, 9.5, 5), S('attic', 3, 6, 2),
  S('laundry', 1, -9.5, -9), S('pantry', 1, 13, -9),
  S('shed', 1, -30, 22.5), S('barn', 1, 45, -48), S('chapel', 1, -56, -44), S('camp', 1, -32, -70), S('dock', 1, -47, 56),
  S('gas', 1, 30, 73), S('lookout', 1, -84, -76), S('windmill', 1, 78, -27), S('bridge', 1, 40, -36), S('orchard', 1, -62, 10), S('field', 1, 90, 40),
];
export const ITEM_SPAWNS: SpawnPt[] = [
  S('living', 1, -10, 10.5), S('study', 1, -7.5, -2), S('kitchen', 1, 8, -10), S('pantry', 1, 13, -8), S('laundry', 1, -7, -10), S('garage', 1, 13, 5.5),
  S('dining', 1, 8, 2), S('bed1', 2, -8, 10), S('bed2', 2, -7, -2.5), S('bed3', 2, 9, 9), S('bath', 2, -9, -6), S('ulaundry', 2, 7, -7), S('upper_hall', 2, -2.5, 8),
  S('workshop', 0, -10, -8), S('cellar', 0, -11, 8), S('boiler', 0, 10, -5.5), S('storage', 0, 12, 2), S('b_corridor', 0, -3, 5), S('attic', 3, 2, 4), S('attic', 3, -4, 6),
  S('garden', 1, 22, 14), S('garden', 1, -22, 12), S('garden', 1, 5, -22), S('shed', 1, -29, 18), S('barn', 1, 42, -50), S('chapel', 1, -55, -48),
  S('camp', 1, -33, -66), S('dock', 1, -45, 56), S('gas', 1, 27, 73), S('lookout', 1, -82, -78), S('windmill', 1, 76, -26), S('bridge', 1, 36, -34),
  S('orchard', 1, -60, 12), S('road', 1, 2, 50), S('field', 1, 88, 36), S('stream', 1, 50, 20),
];

// ---------------- Trees and rocks ----------------
export interface Tree { x: number; z: number; s: number; kind: number }
export const TREES: Tree[] = [];
export const ROCKS: { x: number; z: number; s: number }[] = [];
(function genScatter() {
  const rng = makeRng(777);
  const clearOf = (x: number, z: number) => {
    if (Math.abs(x) < 42 && Math.abs(z) < 38) return false;
    for (const f of FLATS) if (Math.hypot(x - f.x, z - f.z) < f.r1 + 2) return false;
    if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 3) return false;
    if (Math.abs(x - streamX(z)) < 7) return false;
    if (roadDist(x, z).d < 4) return false;
    if (Math.hypot(x + 88, z + 82) < 14) return false;
    return true;
  };
  let n = 0, guard = 0;
  while (n < 170 && guard++ < 6000) {
    const x = (rng() * 2 - 1) * 108, z = (rng() * 2 - 1) * 108;
    if (!clearOf(x, z)) continue;
    TREES.push({ x, z, s: 0.8 + rng() * 0.8, kind: Math.floor(rng() * 3) }); n++;
  }
  // dense boundary band (outside collision interest, clamp handles the edge)
  for (let i = 0; i < 900; i++) {
    const side = Math.floor(rng() * 4), a = (rng() * 2 - 1) * 135, depth = 112 + rng() * 22;
    const x = side < 2 ? (side === 0 ? -depth : depth) : a;
    const z = side < 2 ? a : (side === 2 ? -depth : depth);
    TREES.push({ x, z, s: 1.0 + rng() * 1.0, kind: Math.floor(rng() * 3) });
  }
  n = 0; guard = 0;
  while (n < 45 && guard++ < 3000) {
    const x = (rng() * 2 - 1) * 112, z = (rng() * 2 - 1) * 112;
    if (!clearOf(x, z)) continue;
    ROCKS.push({ x, z, s: 0.7 + rng() * 1.3 }); n++;
  }
})();
export const INNER_TREE_COUNT = 170;

// ---------------- Colliders ----------------
function buildColliders(): Collider[] {
  const out: Collider[] = [];
  const add = (x0: number, z0: number, x1: number, z1: number, lv: number, sight = true, door?: string) =>
    out.push({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1), lv, sight, door });
  for (const w of walls) {
    const t = (w.style === 'fence' ? 0.2 : WALL_T) / 2;
    const lv = Lmask(w.level);
    const sight = w.style !== 'fence';
    const ops = [...w.openings].sort((p, q) => p.a - q.a);
    let cur = w.a;
    const seg = (a: number, b: number) => {
      if (b - a < 0.01) return;
      if (w.axis === 'x') add(a, w.c - t, b, w.c + t, lv, sight); else add(w.c - t, a, w.c + t, b, lv, sight);
    };
    for (const op of ops) {
      seg(cur, op.a);
      if (op.kind === 'w' || op.kind === 'g') {
        if (op.kind === 'g') {
          if (w.axis === 'x') add(op.a, w.c - 0.1, op.b, w.c + 0.1, lv, true, op.id); else add(w.c - 0.1, op.a, w.c + 0.1, op.b, lv, true, op.id);
        } else seg(op.a, op.b);
      } else if (op.kind === 'd') {
        if (w.axis === 'x') add(op.a, w.c - 0.1, op.b, w.c + 0.1, lv, true, op.id); else add(w.c - 0.1, op.a, w.c + 0.1, op.b, lv, true, op.id);
      }
      cur = op.b;
    }
    seg(cur, w.b);
  }
  for (const p of props) {
    if (!p.collide) continue;
    add(p.x - p.w / 2, p.z - p.d / 2, p.x + p.w / 2, p.z + p.d / 2, Lmask(p.level), p.h > 1.2);
  }
  for (const s of STAIRS) {
    // side rails on both levels
    const both = Lmask(s.lvA, s.lvB);
    if (s.axis === 'z') {
      add(s.x0 - 0.08, s.z0, s.x0 + 0.08, s.z1, both, false); add(s.x1 - 0.08, s.z0, s.x1 + 0.08, s.z1, both, false);
      const capS = s.s, capE = s.e; // cap at start blocks lvB; cap at end blocks lvA
      const dirS = Math.sign(s.e - s.s);
      add(s.x0, capS, s.x1, capS + dirS * 0.2, Lmask(s.lvB), false);
      add(s.x0, capE, s.x1, capE - dirS * 0.2, Lmask(s.lvA), false);
    } else {
      add(s.x0, s.z0 - 0.08, s.x1, s.z0 + 0.08, both, false); add(s.x0, s.z1 - 0.08, s.x1, s.z1 + 0.08, both, false);
      const dirS = Math.sign(s.e - s.s);
      add(s.s, s.z0, s.s + dirS * 0.2, s.z1, Lmask(s.lvB), false);
      add(s.e, s.z0, s.e - dirS * 0.2, s.z1, Lmask(s.lvA), false);
    }
  }
  // attic: nothing beyond the knee-wall rectangle on level 3 is walkable; knee walls handle that.
  // trees / rocks
  for (let i = 0; i < INNER_TREE_COUNT; i++) {
    const t = TREES[i]; const r = 0.32 * t.s; add(t.x - r, t.z - r, t.x + r, t.z + r, Lmask(1), true);
  }
  for (const r of ROCKS) { const q = 0.55 * r.s; add(r.x - q, r.z - q, r.x + q, r.z + q, Lmask(1), false); }
  // windmill base
  add(75.5, -24.5, 80.5, -19.5, Lmask(1), true);
  // gas station canopy posts
  for (const [x, z] of [[22, 62], [38, 62], [22, 68], [38, 68]]) add(x - 0.3, z - 0.3, x + 0.3, z + 0.3, Lmask(1), false);
  return out;
}

export interface GameMap {
  colliders: Collider[]; walls: WallSeg[]; doors: Door[]; rooms: Room[]; stairs: Stair[]; props: Prop[];
  hides: HideSpot[]; passages: Passage[]; structures: Structure[]; doorById: Map<string, Door>;
}
let cached: GameMap | null = null;
export function getMap(): GameMap {
  if (!cached) {
    cached = {
      colliders: buildColliders(), walls, doors, rooms: ROOMS, stairs: STAIRS, props, hides: HIDES, passages: PASSAGES, structures,
      doorById: new Map(doors.map((d) => [d.id, d])),
    };
  }
  return cached;
}

export const levelY = (level: number) => LEVEL_Y[level] ?? 0;
export { terrainHeight };

/** Broken glass patches: loud footsteps even when sneaking. */
export const GLASS_PATCHES: { level: number; x: number; z: number; r: number }[] = [
  { level: 1, x: -11.5, z: -2.8, r: 1.4 },
  { level: 2, x: -8.5, z: 6.0, r: 1.3 },
  { level: 0, x: -10, z: -4.5, r: 1.5 },
];
