// Server-side "world" helper: map + nav graph + snapped spawn/item points + safety predicates.
import { ROUTE_ITEMS, type BonusKind, type ItemKind } from './constants';
import { hasLOS } from './collision';
import { buildNav, components, distancesFrom, nearestNode, type Nav } from './nav';
import { CAR_POS, EXITS, HUNTER_SPAWNS, ITEM_SPAWNS, SURVIVOR_SPAWNS, getMap, type GameMap, type Pt, type SpawnPt } from './map';
import { shuffle, type Rng } from './rng';

export interface Snapped extends SpawnPt { node: number }
export interface World {
  map: GameMap; nav: Nav; main: number; comp: Int32Array;
  spawns: Snapped[]; items: Snapped[];
  hunterNodes: number[]; hunterDist: Float64Array[];
}

let cached: World | null = null;
export function getWorld(): World {
  if (cached) return cached;
  const map = getMap();
  const nav = buildNav(map);
  const comp = components(nav);
  const counts = new Map<number, number>();
  for (const c of comp) counts.set(c, (counts.get(c) ?? 0) + 1);
  let main = 0, best = -1;
  for (const [c, n] of counts) if (n > best) { best = n; main = c; }
  const restricted: Pt[] = [
    ...map.hides.map((h) => ({ x: h.stand.x, z: h.stand.z, level: h.level })),
    ...map.passages.flatMap((p) => [p.a, p.b]),
    { x: EXITS.front.x, z: EXITS.front.z, level: 1 }, { x: CAR_POS.x, z: CAR_POS.z, level: 1 },
  ];
  const snap = (list: SpawnPt[], avoid: boolean): Snapped[] => {
    const out: Snapped[] = [];
    for (const p of list) {
      const node = nearestNode(nav, p.x, p.z, p.level, 3.5);
      if (node < 0 || comp[node] !== main) continue;
      const q: Snapped = { zone: p.zone, level: p.level, x: nav.x[node], z: nav.z[node], node };
      if (avoid && restricted.some((r) => r.level === q.level && Math.hypot(r.x - q.x, r.z - q.z) < 1.8)) continue;
      out.push(q);
    }
    return out;
  };
  const hunterNodes = HUNTER_SPAWNS.map((h) => nearestNode(nav, h.x, h.z, h.level, 4));
  cached = {
    map, nav, main, comp, spawns: snap(SURVIVOR_SPAWNS, true), items: snap(ITEM_SPAWNS, true),
    hunterNodes, hunterDist: hunterNodes.map((n) => distancesFrom(nav, n, true).dist),
  };
  return cached;
}

export const MIN_SPAWN_PATH = 30;

export interface HunterPos { x: number; z: number; level: number }

/** Path distance (survivor graph, conservative) from a hunter position to a node. */
export function pathDistFromHunter(w: World, h: HunterPos, node: number, cache?: Map<string, Float64Array>): number {
  const key = `${h.level}:${Math.round(h.x)}:${Math.round(h.z)}`;
  let d = cache?.get(key);
  if (!d) {
    const n = nearestNode(w.nav, h.x, h.z, h.level, 6);
    if (n < 0) return 0;
    d = distancesFrom(w.nav, n, true).dist;
    cache?.set(key, d);
  }
  return d[node];
}

export function isSafeSpawn(w: World, p: Snapped, hunters: HunterPos[], cache?: Map<string, Float64Array>): boolean {
  for (const h of hunters) {
    if (pathDistFromHunter(w, h, p.node, cache) < MIN_SPAWN_PATH) return false;
    if (h.level === p.level && hasLOS(h.x, h.z, p.x, p.z, p.level, () => true, w.map)) return false;
  }
  return true;
}

/** Choose `count` survivor spawns in distinct zones, preferring zones not in `occupied`. */
export function pickSpawns(w: World, rng: Rng, hunters: HunterPos[], count: number, occupied: string[] = []): Snapped[] {
  const cache = new Map<string, Float64Array>();
  const safe = w.spawns.filter((s) => isSafeSpawn(w, s, hunters, cache));
  const out: Snapped[] = [];
  const zones = new Set<string>();
  const order = shuffle(rng, safe);
  for (const pass of [0, 1]) {
    for (const s of order) {
      if (out.length >= count) break;
      if (zones.has(s.zone)) continue;
      if (pass === 0 && occupied.includes(s.zone)) continue;
      out.push(s); zones.add(s.zone);
    }
  }
  if (out.length < count) throw new Error('not enough safe spawn zones');
  return out;
}

export interface ItemPlacement { kind: ItemKind; pt: Snapped }
export interface BonusPlacement { kind: BonusKind; pt: Snapped }

export function rollItems(w: World, rng: Rng): { essentials: ItemPlacement[]; bonus: BonusPlacement[] } {
  const pts = shuffle(rng, w.items);
  const used = new Set<Snapped>();
  const essentials: ItemPlacement[] = [];
  for (const route of ['front', 'car'] as const) {
    const zonesUsed: string[] = [];
    for (const kind of ROUTE_ITEMS[route]) {
      const pt = pts.find((p) => !used.has(p) && !zonesUsed.includes(p.zone));
      if (!pt) throw new Error('item roll failed');
      used.add(pt); zonesUsed.push(pt.zone);
      essentials.push({ kind, pt });
    }
  }
  const bonus: BonusPlacement[] = [];
  const kinds: BonusKind[] = ['freeze', 'freeze', 'flash', 'flash'];
  for (const kind of kinds) {
    const pt = pts.find((p) => !used.has(p));
    if (!pt) break;
    used.add(pt); bonus.push({ kind, pt });
  }
  return { essentials, bonus };
}

/** Trap placement forbidden near spawn points, exits, hunter spawn and passage mouths. */
export function trapForbidden(w: World, x: number, z: number, level: number): boolean {
  const near = (p: { x: number; z: number; level: number }, r: number) => p.level === level && Math.hypot(p.x - x, p.z - z) < r;
  for (const s of w.spawns) if (near(s, 2.5)) return true;
  for (const h of HUNTER_SPAWNS) if (near(h, 3)) return true;
  for (const p of w.map.passages) { if (near(p.a, 2.6) || near(p.b, 2.6)) return true; }
  if (near({ x: EXITS.front.x, z: EXITS.front.z, level: 1 }, 3.5)) return true;
  if (near({ x: CAR_POS.x, z: CAR_POS.z, level: 1 }, 3.5)) return true;
  return false;
}

/** A safe reachable spot near a location (a nav node in the main component). */
export function dropSpot(w: World, x: number, z: number, level: number): { x: number; z: number; level: number } {
  for (const maxD of [3, 6, 12]) {
    let best = -1, bd = maxD;
    const n = nearestNode(w.nav, x, z, level, maxD);
    if (n >= 0 && w.comp[n] === w.main) { best = n; bd = 0; }
    if (best >= 0 && bd === 0) return { x: w.nav.x[best], z: w.nav.z[best], level };
  }
  // fall back to the closest main-component node on level 1
  const n = nearestNode(w.nav, x, z, 1, 40);
  return { x: w.nav.x[n], z: w.nav.z[n], level: 1 };
}
