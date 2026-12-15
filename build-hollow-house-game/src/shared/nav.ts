// Shared navigation graph built from the same colliders as the physics. Used by bots,
// spawn safety (path distance) and the map validator.
import { BOUND, LEVEL_Y } from './constants';
import { circleFree, stairAt, stairProgress } from './collision';
import { getMap, roomAt, type GameMap } from './map';

export interface Nav {
  x: number[]; z: number[]; level: number[]; fine: boolean[];
  to: number[][]; w: number[][]; sv: boolean[][];
  hash: Map<string, number[]>;
}
const HC = 4;
const hkey = (level: number, cx: number, cz: number) => `${level}:${cx}:${cz}`;

export function buildNav(map: GameMap = getMap()): Nav {
  const nav: Nav = { x: [], z: [], level: [], fine: [], to: [], w: [], sv: [], hash: new Map() };
  const openAll = (id: string) => map.doorById.get(id)?.kind !== 'garage';
  const addNode = (x: number, z: number, level: number, fine: boolean) => {
    const i = nav.x.length;
    nav.x.push(x); nav.z.push(z); nav.level.push(level); nav.fine.push(fine);
    nav.to.push([]); nav.w.push([]); nav.sv.push([]);
    const k = hkey(level, Math.floor(x / HC), Math.floor(z / HC));
    const l = nav.hash.get(k);
    if (l) l.push(i); else nav.hash.set(k, [i]);
    return i;
  };
  const free = (x: number, z: number, level: number, r = 0.45) => circleFree(x, z, r, level, openAll, map);
  const segClear = (ax: number, az: number, bx: number, bz: number, level: number) => {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / 0.5));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (!free(ax + (bx - ax) * t, az + (bz - az) * t, level, 0.32)) return false;
    }
    return true;
  };
  const link = (a: number, b: number, sv = false, extra = 0) => {
    const d = Math.hypot(nav.x[a] - nav.x[b], nav.z[a] - nav.z[b]) + extra;
    nav.to[a].push(b); nav.w[a].push(d); nav.sv[a].push(sv);
    nav.to[b].push(a); nav.w[b].push(d); nav.sv[b].push(sv);
  };

  // --- grid nodes ---
  const inFine = (x: number, z: number) => x > -17.5 && x < 17.5 && z > -15 && z < 15;
  for (let x = -BOUND + 2; x <= BOUND - 2; x += 3) for (let z = -BOUND + 2; z <= BOUND - 2; z += 3) {
    if (inFine(x, z)) continue;
    if (stairAt(map, x, z, 1)) continue;
    if (free(x, z, 1)) addNode(x, z, 1, false);
  }
  for (const level of [0, 1, 2, 3]) {
    for (let x = -17; x <= 17; x += 1.5) for (let z = -14.5; z <= 14.5; z += 1.5) {
      if (level !== 1 && !roomAt(level, x, z)) continue;
      if (stairAt(map, x, z, level)) continue;
      if (free(x, z, level)) addNode(x, z, level, true);
    }
  }
  const gridCount = nav.x.length;

  // --- door / arch nodes ---
  for (const w of map.walls) {
    for (const op of w.openings) {
      if (op.kind !== 'd' && op.kind !== 'o') continue;
      const mid = (op.a + op.b) / 2;
      for (const off of [-1.1, 0, 1.1]) {
        const x = w.axis === 'x' ? mid : w.c + off;
        const z = w.axis === 'x' ? w.c + off : mid;
        if (free(x, z, w.level, 0.4)) addNode(x, z, w.level, true);
      }
    }
  }

  // --- link nodes on the same level ---
  const ndist = (i: number, j: number) => Math.hypot(nav.x[i] - nav.x[j], nav.z[i] - nav.z[j]);
  const have = new Set<string>();
  for (let i = 0; i < nav.x.length; i++) {
    const level = nav.level[i];
    const cx = Math.floor(nav.x[i] / HC), cz = Math.floor(nav.z[i] / HC);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const l = nav.hash.get(hkey(level, cx + a, cz + b));
      if (!l) continue;
      for (const j of l) {
        if (j <= i) continue;
        const d = ndist(i, j);
        const rad = nav.fine[i] && nav.fine[j] ? 2.3 : 4.4;
        if (d > rad || d < 0.01) continue;
        const key = i + ':' + j;
        if (have.has(key)) continue;
        if (!segClear(nav.x[i], nav.z[i], nav.x[j], nav.z[j], level)) continue;
        have.add(key);
        link(i, j);
      }
    }
  }
  void gridCount;

  const nearest = (x: number, z: number, level: number, maxD: number, skipStairNodes = true) => {
    let best = -1, bd = maxD;
    const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
    const R = Math.ceil(maxD / HC);
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const l = nav.hash.get(hkey(level, cx + a, cz + b));
      if (!l) continue;
      for (const j of l) {
        if (skipStairNodes && stairAt(map, nav.x[j], nav.z[j], level) && false) continue;
        const d = Math.hypot(nav.x[j] - x, nav.z[j] - z);
        if (d < bd) { bd = d; best = j; }
      }
    }
    return best;
  };

  // --- stairs: chain nodes between the two levels ---
  for (const s of map.stairs) {
    const len = Math.abs(s.e - s.s);
    const n = Math.ceil(len / 1.0);
    const chain: number[] = [];
    for (let k = 0; k <= n; k++) {
      const t = 0.03 + (0.94 * k) / n;
      const c = s.s + (s.e - s.s) * t;
      const x = s.axis === 'x' ? c : (s.x0 + s.x1) / 2;
      const z = s.axis === 'x' ? (s.z0 + s.z1) / 2 : c;
      const lvl = stairProgress(s, x, z) >= 0.5 ? s.lvB : s.lvA;
      chain.push(addNode(x, z, lvl, true));
      if (k > 0) {
        const a = chain[k - 1], b = chain[k];
        nav.to[a].push(b); nav.w[a].push(Math.hypot(nav.x[a] - nav.x[b], nav.z[a] - nav.z[b]) * 1.1); nav.sv[a].push(false);
        nav.to[b].push(a); nav.w[b].push(Math.hypot(nav.x[a] - nav.x[b], nav.z[a] - nav.z[b]) * 1.1); nav.sv[b].push(false);
      }
    }
    const attach = (ci: number, lvl: number) => {
      let tried = 0;
      for (const rad of [2.0, 3.0, 4.0]) {
        const cx = Math.floor(nav.x[ci] / HC), cz = Math.floor(nav.z[ci] / HC);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          const l = nav.hash.get(hkey(lvl, cx + a, cz + b));
          if (!l) continue;
          for (const j of l) {
            if (j === ci || chain.includes(j)) continue;
            if (stairAt(map, nav.x[j], nav.z[j], lvl)) continue;
            if (ndist(ci, j) > rad) continue;
            if (!segClear(nav.x[ci], nav.z[ci], nav.x[j], nav.z[j], lvl)) continue;
            link(ci, j); tried++;
          }
        }
        if (tried > 0) return;
      }
    };
    attach(chain[0], s.lvA);
    attach(chain[chain.length - 1], s.lvB);
  }

  // --- survivor-only passages ---
  for (const p of map.passages) {
    const a = nearest(p.a.x, p.a.z, p.a.level, 3), b = nearest(p.b.x, p.b.z, p.b.level, 3);
    if (a >= 0 && b >= 0) {
      const d = p.dur * 3;
      nav.to[a].push(b); nav.w[a].push(d); nav.sv[a].push(true);
      if (!p.oneWay) { nav.to[b].push(a); nav.w[b].push(d); nav.sv[b].push(true); }
    }
  }
  return nav;
}

// ---------- queries ----------
export function nearestNode(nav: Nav, x: number, z: number, level: number, maxD = 6): number {
  let best = -1, bd = maxD;
  const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
  const R = Math.ceil(maxD / HC);
  for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
    const l = nav.hash.get(hkey(level, cx + a, cz + b));
    if (!l) continue;
    for (const j of l) {
      const d = Math.hypot(nav.x[j] - x, nav.z[j] - z);
      if (d < bd) { bd = d; best = j; }
    }
  }
  return best;
}

class Heap {
  d: number[] = []; n: number[] = [];
  get size() { return this.d.length; }
  push(dist: number, node: number) {
    const D = this.d, N = this.n;
    let i = D.length; D.push(dist); N.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (D[p] <= D[i]) break;
      [D[p], D[i]] = [D[i], D[p]]; [N[p], N[i]] = [N[i], N[p]]; i = p;
    }
  }
  pop(): [number, number] {
    const D = this.d, N = this.n;
    const rd = D[0], rn = N[0];
    const ld = D.pop()!, ln = N.pop()!;
    if (D.length) {
      D[0] = ld; N[0] = ln;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < D.length && D[l] < D[m]) m = l;
        if (r < D.length && D[r] < D[m]) m = r;
        if (m === i) break;
        [D[m], D[i]] = [D[i], D[m]]; [N[m], N[i]] = [N[i], N[m]]; i = m;
      }
    }
    return [rd, rn];
  }
}

export function distancesFrom(nav: Nav, src: number, survivor: boolean): { dist: Float64Array; prev: Int32Array } {
  const n = nav.x.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const h = new Heap();
  dist[src] = 0; h.push(0, src);
  while (h.size) {
    const [d, u] = h.pop();
    if (d > dist[u]) continue;
    const to = nav.to[u], w = nav.w[u], sv = nav.sv[u];
    for (let k = 0; k < to.length; k++) {
      if (sv[k] && !survivor) continue;
      const v = to[k], nd = d + w[k];
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; h.push(nd, v); }
    }
  }
  return { dist, prev };
}

/** A* path (node indices) from a to b. */
export function findPath(nav: Nav, a: number, b: number, survivor: boolean): number[] | null {
  if (a < 0 || b < 0) return null;
  const n = nav.x.length;
  const g = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const h = new Heap();
  const hf = (i: number) => Math.hypot(nav.x[i] - nav.x[b], nav.z[i] - nav.z[b]) * (nav.level[i] === nav.level[b] ? 1 : 0.3);
  g[a] = 0; h.push(hf(a), a);
  while (h.size) {
    const [, u] = h.pop();
    if (u === b) break;
    const to = nav.to[u], w = nav.w[u], sv = nav.sv[u];
    for (let k = 0; k < to.length; k++) {
      if (sv[k] && !survivor) continue;
      const v = to[k], ng = g[u] + w[k];
      if (ng < g[v]) { g[v] = ng; prev[v] = u; h.push(ng + hf(v), v); }
    }
  }
  if (!isFinite(g[b])) return null;
  const path: number[] = [];
  for (let c = b; c !== -1; c = prev[c]) path.push(c);
  return path.reverse();
}

export function components(nav: Nav): Int32Array {
  const n = nav.x.length;
  const comp = new Int32Array(n).fill(-1);
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (comp[i] >= 0) continue;
    const st = [i]; comp[i] = c;
    while (st.length) {
      const u = st.pop()!;
      for (let k = 0; k < nav.to[u].length; k++) {
        const v = nav.to[u][k];
        if (comp[v] < 0) { comp[v] = c; st.push(v); }
      }
    }
    c++;
  }
  return comp;
}
export const nodeY = (nav: Nav, i: number) => LEVEL_Y[nav.level[i]];
