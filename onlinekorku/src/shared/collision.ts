// Shared kinematic collision + character movement. Runs identically on client (prediction) and server (authority).
import { BOUND, DEEP_WATER, LEVEL_Y } from './constants';
import { groundY } from './terrain';
import { type Collider, type GameMap, type Stair, getMap } from './map';

export interface Body { x: number; z: number; y: number; level: number }
export type DoorOpenFn = (id: string) => boolean;
const noDoors: DoorOpenFn = () => false;

const CELL = 8;
const OFF = 136;
const NC = Math.ceil((OFF * 2) / CELL);
export class ColliderIndex {
  cells: number[][] = [];
  constructor(public cols: Collider[]) {
    for (let i = 0; i < NC * NC; i++) this.cells.push([]);
    cols.forEach((c, i) => {
      const cx0 = Math.max(0, Math.floor((c.x0 + OFF) / CELL)), cx1 = Math.min(NC - 1, Math.floor((c.x1 + OFF) / CELL));
      const cz0 = Math.max(0, Math.floor((c.z0 + OFF) / CELL)), cz1 = Math.min(NC - 1, Math.floor((c.z1 + OFF) / CELL));
      for (let a = cx0; a <= cx1; a++) for (let b = cz0; b <= cz1; b++) this.cells[a * NC + b].push(i);
    });
  }
  /** Collect colliders possibly overlapping the box (may contain duplicates filtered by stamp). */
  private stamp = 0;
  private seen: number[] = [];
  query(x0: number, z0: number, x1: number, z1: number, level: number, cb: (c: Collider) => void) {
    this.stamp++;
    if (this.seen.length < this.cols.length) this.seen = new Array(this.cols.length).fill(0);
    const cx0 = Math.max(0, Math.floor((x0 + OFF) / CELL)), cx1 = Math.min(NC - 1, Math.floor((x1 + OFF) / CELL));
    const cz0 = Math.max(0, Math.floor((z0 + OFF) / CELL)), cz1 = Math.min(NC - 1, Math.floor((z1 + OFF) / CELL));
    const bit = 1 << level;
    for (let a = cx0; a <= cx1; a++) for (let b = cz0; b <= cz1; b++) {
      for (const i of this.cells[a * NC + b]) {
        if (this.seen[i] === this.stamp) continue;
        this.seen[i] = this.stamp;
        const c = this.cols[i];
        if (!(c.lv & bit)) continue;
        if (c.x1 < x0 || c.x0 > x1 || c.z1 < z0 || c.z0 > z1) continue;
        cb(c);
      }
    }
  }
}
const idxCache = new WeakMap<GameMap, ColliderIndex>();
export function getIndex(map: GameMap = getMap()): ColliderIndex {
  let i = idxCache.get(map);
  if (!i) { i = new ColliderIndex(map.colliders); idxCache.set(map, i); }
  return i;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function pushOut(c: Collider, x: number, z: number, r: number): [number, number] | null {
  const cx = clamp(x, c.x0, c.x1), cz = clamp(z, c.z0, c.z1);
  const dx = x - cx, dz = z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return null;
  if (d2 > 1e-9) { const d = Math.sqrt(d2); const k = (r - d) / d; return [dx * k, dz * k]; }
  const l = x - c.x0, rr = c.x1 - x, t = z - c.z0, b = c.z1 - z;
  const m = Math.min(l, rr, t, b);
  if (m === l) return [-(l + r), 0];
  if (m === rr) return [rr + r, 0];
  if (m === t) return [0, -(t + r)];
  return [0, b + r];
}

export function blockedTerrain(level: number, x: number, z: number): boolean {
  if (level !== 1) return false;
  return groundY(x, z) < DEEP_WATER;
}

/** True if a circle at (x,z) overlaps no collider. */
export function circleFree(x: number, z: number, r: number, level: number, isOpen: DoorOpenFn = noDoors, map = getMap()): boolean {
  let free = true;
  getIndex(map).query(x - r, z - r, x + r, z + r, level, (c) => {
    if (!free) return;
    if (c.door && isOpen(c.door)) return;
    if (pushOut(c, x, z, r)) free = false;
  });
  if (free && blockedTerrain(level, x, z)) free = false;
  if (Math.abs(x) > BOUND || Math.abs(z) > BOUND) free = false;
  return free;
}

function resolve(x: number, z: number, r: number, level: number, isOpen: DoorOpenFn, map: GameMap): [number, number] {
  const idx = getIndex(map);
  for (let it = 0; it < 3; it++) {
    let moved = false;
    idx.query(x - r, z - r, x + r, z + r, level, (c) => {
      if (c.door && isOpen(c.door)) return;
      const p = pushOut(c, x, z, r);
      if (p) { x += p[0]; z += p[1]; moved = true; }
    });
    if (!moved) break;
  }
  return [x, z];
}

export function stairProgress(s: Stair, x: number, z: number): number {
  const c = s.axis === 'z' ? z : x;
  return clamp((c - s.s) / (s.e - s.s), 0, 1);
}
export function stairAt(map: GameMap, x: number, z: number, level: number): Stair | null {
  for (const s of map.stairs) {
    if (level !== s.lvA && level !== s.lvB) continue;
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return s;
  }
  return null;
}

/** Updates y and level from x/z. Stairs switch level at progress 0.5 (rails/caps prevent exploits). */
export function resolveLevelY(b: Body, map = getMap()) {
  const s = stairAt(map, b.x, b.z, b.level);
  if (s) {
    const t = stairProgress(s, b.x, b.z);
    b.y = LEVEL_Y[s.lvA] + (LEVEL_Y[s.lvB] - LEVEL_Y[s.lvA]) * t;
    b.level = t >= 0.5 ? s.lvB : s.lvA;
    return;
  }
  b.y = b.level === 1 ? groundY(b.x, b.z) : LEVEL_Y[b.level];
}

/** Move a body by (dx,dz) with sliding collision. */
export function moveBody(b: Body, dx: number, dz: number, r: number, isOpen: DoorOpenFn = noDoors, map = getMap()) {
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / 0.2));
  const sx = dx / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    let nx = b.x + sx, nz = b.z;
    if (!blockedTerrain(b.level, nx, nz) && Math.abs(nx) <= BOUND) { [nx, nz] = resolve(nx, nz, r, b.level, isOpen, map); b.x = nx; b.z = nz; }
    nx = b.x; nz = b.z + sz;
    if (!blockedTerrain(b.level, nx, nz) && Math.abs(nz) <= BOUND) { [nx, nz] = resolve(nx, nz, r, b.level, isOpen, map); b.x = nx; b.z = nz; }
    // keep inside bounds even after push
    b.x = clamp(b.x, -BOUND, BOUND); b.z = clamp(b.z, -BOUND, BOUND);
    resolveLevelY(b, map);
  }
  if (len === 0) resolveLevelY(b, map);
}

/** Line of sight between two points on the same level (levels must match). */
export function hasLOS(ax: number, az: number, bx: number, bz: number, level: number, isOpen: DoorOpenFn = noDoors, map = getMap()): boolean {
  let clear = true;
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
  const dx = bx - ax, dz = bz - az;
  getIndex(map).query(x0, z0, x1, z1, level, (c) => {
    if (!clear || !c.sight) return;
    if (c.door && isOpen(c.door)) return;
    let tmin = 0, tmax = 1;
    if (Math.abs(dx) < 1e-9) { if (ax < c.x0 || ax > c.x1) return; } else {
      let t1 = (c.x0 - ax) / dx, t2 = (c.x1 - ax) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    }
    if (Math.abs(dz) < 1e-9) { if (az < c.z0 || az > c.z1) return; } else {
      let t1 = (c.z0 - az) / dz, t2 = (c.z1 - az) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    }
    if (tmin <= tmax) clear = false;
  });
  return clear;
}

/** Surface type under a body, for footstep sounds. */
export function surfaceKey(map: GameMap, level: number, x: number, z: number): string {
  for (const r of map.rooms) {
    if (r.level === level && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return r.floor;
  }
  return '';
}
