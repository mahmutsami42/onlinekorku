// Procedural heightfield shared by client rendering and server collision.
import { BOUND, DEEP_WATER, WATER_Y } from './constants';

function hash2(ix: number, iz: number): number {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(t: number) {
  return t * t * (3 - 2 * t);
}
export function vnoise(x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = smooth(x - ix), fz = smooth(z - iz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
export const sstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export const HOUSE = { x0: -15, z0: -12.5, x1: 15, z1: 12.5 };
export const LAKE = { x: -72, z: 58, r: 27 };
export const HILL = { x: -88, z: -82, r: 26, h: 9 };
export const streamX = (z: number) => 58 + 17 * Math.sin(z / 38) + 6 * Math.sin(z / 15 + 1);

/** Areas flattened to y=0 (POIs). */
export const FLATS: { x: number; z: number; r0: number; r1: number }[] = [
  { x: 0, z: 0, r0: 24, r1: 40 }, // mansion + garden
  { x: -30, z: 18, r0: 8, r1: 16 }, // shed
  { x: 45, z: -48, r0: 12, r1: 22 }, // barn
  { x: 78, z: -22, r0: 7, r1: 14 }, // windmill
  { x: -55, z: -45, r0: 11, r1: 20 }, // chapel
  { x: -32, z: -72, r0: 11, r1: 20 }, // camp
  { x: 30, z: 75, r0: 13, r1: 22 }, // gas station
];

export interface Platform { x0: number; z0: number; x1: number; z1: number; y: number }
export const PLATFORMS: Platform[] = [
  { x0: -58, z0: 54.5, x1: -42, z1: 57.5, y: 0.25 }, // lake dock
];

export interface RoadPoly { pts: [number, number][]; w: number; kind: 'gravel' | 'dirt' }
export const ROADS: RoadPoly[] = [
  { pts: [[0, 13], [0, 30], [2, 48], [6, 62], [22, 72], [30, 74]], w: 3.4, kind: 'gravel' },
  { pts: [[2, 48], [18, 34], [32, 8], [34, -24], [40, -43]], w: 3, kind: 'dirt' },
  { pts: [[6, 62], [-14, 66], [-40, 58]], w: 3, kind: 'dirt' },
  { pts: [[-14, 66], [-26, 40], [-30, 22]], w: 2.6, kind: 'dirt' },
  { pts: [[0, -13], [-4, -30], [-26, -50], [-32, -70]], w: 3, kind: 'dirt' },
  { pts: [[-26, -50], [-50, -46], [-55, -45]], w: 2.6, kind: 'dirt' },
  { pts: [[34, -24], [60, -22], [78, -22]], w: 3, kind: 'dirt' },
  { pts: [[-32, -70], [-60, -78], [-86, -80]], w: 2.4, kind: 'dirt' },
];

export function distToSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
export function roadDist(x: number, z: number): { d: number; road: RoadPoly | null } {
  let best = 1e9;
  let br: RoadPoly | null = null;
  for (const r of ROADS) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const d = distToSeg(x, z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]) - r.w / 2;
      if (d < best) { best = d; br = r; }
    }
  }
  return { d: best, road: br };
}

export function terrainHeight(x: number, z: number): number {
  let h = 4.2 * (vnoise(x / 48 + 11, z / 48 + 7) - 0.45) + 1.4 * (vnoise(x / 17, z / 17) - 0.5) + 0.35 * (vnoise(x / 6, z / 6) - 0.5);
  h = Math.max(h, -0.08);
  // hilltop lookout
  const dh = Math.hypot(x - HILL.x, z - HILL.z);
  h += HILL.h * (1 - sstep(HILL.r * 0.35, HILL.r, dh));
  // flatten POIs
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    const w = 1 - sstep(f.r0, f.r1, d);
    if (w > 0) h = h * (1 - w);
  }
  // stream channel
  const ds = Math.abs(x - streamX(z));
  const bank = sstep(1.8, 14, ds);
  h = h * bank;
  h = h * (1 - (1 - sstep(1.2, 5.5, ds)) * 0) ;
  const chan = 1 - sstep(1.4, 4.2, ds);
  h = h * (1 - chan) + -0.62 * chan;
  // lake
  const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
  const lk = 1 - sstep(LAKE.r * 0.55, LAKE.r, dl);
  h = h * (1 - lk) + (-2.6) * lk;
  // inside the mansion footprint the terrain is hidden/flat
  return h;
}

export function platformAt(x: number, z: number): Platform | null {
  for (const p of PLATFORMS) if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) return p;
  return null;
}

/** Ground height including platforms (dock, bridge deck). */
export function groundY(x: number, z: number): number {
  const t = terrainHeight(x, z);
  const p = platformAt(x, z);
  if (p) return Math.max(t, p.y);
  // bridge across the stream
  if (z > -31.5 && z < -28.5) {
    const sx = streamX(-30);
    if (Math.abs(x - sx) < 6.5) return Math.max(t, 0.35);
  }
  return t;
}

export function isDeepWater(x: number, z: number): boolean {
  return groundY(x, z) < DEEP_WATER;
}
export function inBounds(x: number, z: number): boolean {
  return Math.abs(x) <= BOUND && Math.abs(z) <= BOUND;
}

export type Surface = 'wood' | 'carpet' | 'tile' | 'concrete' | 'metal' | 'glass' | 'gravel' | 'soil' | 'grass' | 'water';

/** Outdoor surface (level 1, outside the mansion). */
export const WET_PATCHES = [
  { x: 14, z: 22, r: 4 },
  { x: -12, z: 26, r: 3.5 },
  { x: 24, z: -20, r: 3.5 },
];
export function outdoorSurface(x: number, z: number): Surface {
  const h = groundY(x, z);
  if (h < WATER_Y + 0.05 && !platformAt(x, z)) return 'water';
  if (platformAt(x, z)) return 'wood';
  if (z > -31.5 && z < -28.5 && Math.abs(x - streamX(-30)) < 6.5) return 'wood';
  for (const w of WET_PATCHES) if (Math.hypot(x - w.x, z - w.z) < w.r) return 'soil';
  const r = roadDist(x, z);
  if (r.d < 0.3 && r.road) return 'gravel';
  if (Math.hypot(x - 30, z - 75) < 9) return 'concrete';
  return 'grass';
}
