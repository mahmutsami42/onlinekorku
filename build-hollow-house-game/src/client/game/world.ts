'use client';
// Builds the visible 3D world from the SHARED map definition (same walls/props/doors the server collides with).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BOUND, LEVEL_Y, WATER_Y } from '../../shared/constants';
import { CAR_POS, FRONT_DOOR_POS, HIDES, INNER_TREE_COUNT, ROCKS, TREES, getMap, type Prop, type Room, type WallSeg } from '../../shared/map';
import { makeRng } from '../../shared/rng';
import { HOUSE, LAKE, PLATFORMS, groundY, roadDist, streamX, terrainHeight, isDeepWater } from '../../shared/terrain';
import { QUALITY, type Quality } from './settings';
import { beamTexture, grassBladeTexture, radialTexture, stdMat } from './textures';

export interface DoorObj { id: string; kind: string; group: THREE.Group; pivot: THREE.Group; open: number; target: number; axis: 'x' | 'z'; w: number; level: number; x: number; z: number }
export interface HideObj { id: string; pivot: THREE.Group; open: number; target: number; x: number; z: number; level: number }
export interface World {
  root: THREE.Group; doors: Map<string, DoorObj>; hides: Map<string, HideObj>; car: THREE.Group; chain: THREE.Group; lock: THREE.Object3D;
  blades: THREE.Object3D; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; lamps: { x: number; y: number; z: number }[];
  lampLights: THREE.PointLight[]; windows: { x: number; y: number; z: number; w: number; axis: 'x' | 'z'; level: number }[];
  update(dt: number, time: number, cam: THREE.Vector3): void; shadowAt(p: THREE.Vector3): void; dispose(): void;
  garage: DoorObj | null; beams: THREE.Group; sunDir: THREE.Vector3;
}

const tmpC = new THREE.Color();
function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  tmpC.set(color);
  const n = g.attributes.position.count; const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = tmpC.r; a[i * 3 + 1] = tmpC.g; a[i * 3 + 2] = tmpC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function boxGeo(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: THREE.ColorRepresentation, uvm = 0.5): THREE.BufferGeometry {
  const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv; const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] * uvm, uv.getY(i) * dims[f][1] * uvm); }
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(g, color);
}
function cylGeo(cx: number, y0: number, cz: number, r: number, h: number, color: THREE.ColorRepresentation, seg = 10, r2?: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r2 ?? r, r, h, seg); g.translate(cx, y0 + h / 2, cz); return paint(g, color);
}
class Acc {
  m = new Map<string, THREE.BufferGeometry[]>();
  add(k: string, g: THREE.BufferGeometry) { if (g.index) g = g.toNonIndexed(); const l = this.m.get(k); if (l) l.push(g); else this.m.set(k, [g]); }
}

export function buildWorld(scene: THREE.Scene, quality: Quality): World {
  const Q = QUALITY[quality];
  const map = getMap();
  const root = new THREE.Group(); scene.add(root);
  const disposables: { dispose(): void }[] = [];
  const T = Q.tex;
  const M: Record<string, THREE.Material> = {
    siding: stdMat('wood', T), wallpaper: stdMat('wallpaper', T), plaster: stdMat('plaster', T), concrete: stdMat('concrete', T), stone: stdMat('stone', T),
    floor: stdMat('floor', T), fabric: stdMat('fabric', T), tile: stdMat('tile', T), roof: stdMat('shingle', T, { side: THREE.DoubleSide }),
    pwood: stdMat('floor', T), pflat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
    pmetal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.65 }),
    glass: new THREE.MeshPhysicalMaterial({ vertexColors: true, transparent: true, opacity: 0.28, roughness: 0.15, depthWrite: false, side: THREE.DoubleSide }),
    emis: new THREE.MeshStandardMaterial({ vertexColors: true, emissive: new THREE.Color('#ffd9a0'), emissiveIntensity: 0.9 }),
  };
  Object.values(M).forEach((m) => disposables.push(m));
  const acc = new Acc();
  const flush = (a: Acc, cast = true, recv = true) => {
    for (const [k, list] of a.m) {
      const g = mergeGeometries(list, false); if (!g) continue;
      const mesh = new THREE.Mesh(g, M[k] ?? M.pflat); mesh.castShadow = cast && k !== 'glass'; mesh.receiveShadow = recv; root.add(mesh); disposables.push(g);
    }
    a.m.clear();
  };

  // ------------------------------------------------------------ walls
  const windows: World['windows'] = [];
  const doorsList = map.doors;
  const wallKey = (w: WallSeg) => w.style === 'ruin' ? 'stone' : w.style === 'gas' ? 'plaster' : w.level === 0 ? 'concrete' : w.style === 'house' && !w.ext ? 'wallpaper' : 'siding';
  for (const w of map.walls) {
    const th = w.style === 'fence' ? 0.12 : 0.3;
    const y0 = w.level === 1 && w.style !== 'house' ? groundY(w.axis === 'x' ? (w.a + w.b) / 2 : w.c, w.axis === 'x' ? w.c : (w.a + w.b) / 2) - 0.05 : LEVEL_Y[w.level];
    const key = wallKey(w); const y1 = y0 + w.h;
    const ops = [...w.openings].sort((p, q) => p.a - q.a);
    const box = (a: number, b: number, ya: number, yb: number, k = key, c: THREE.ColorRepresentation = w.tint) => {
      if (b - a < 0.01 || yb - ya < 0.01) return;
      acc.add(k, w.axis === 'x' ? boxGeo(a, ya, w.c - th / 2, b, yb, w.c + th / 2, c, 0.5) : boxGeo(w.c - th / 2, ya, a, w.c + th / 2, yb, b, c, 0.5));
    };
    let cur = w.a;
    for (const op of ops) {
      box(cur, op.a, y0, y1);
      if (op.kind === 'd') box(op.a, op.b, Math.min(y1, y0 + 2.25), y1);
      else if (op.kind === 'o') box(op.a, op.b, Math.min(y1, y0 + 2.45), y1);
      else if (op.kind === 'w') {
        box(op.a, op.b, y0, Math.min(y1, y0 + 0.95)); box(op.a, op.b, Math.min(y1, y0 + 2.15), y1);
        const mid = (op.a + op.b) / 2;
        const gl = w.axis === 'x' ? boxGeo(op.a, y0 + 0.95, w.c - 0.02, op.b, y0 + 2.15, w.c + 0.02, '#cfe6ee') : boxGeo(w.c - 0.02, y0 + 0.95, op.a, w.c + 0.02, y0 + 2.15, op.b, '#cfe6ee');
        acc.add('glass', gl);
        // window frame
        const f = 0.06;
        if (w.axis === 'x') { acc.add('pwood', boxGeo(op.a, y0 + 0.93, w.c - 0.16, op.b, y0 + 0.97, w.c + 0.16, '#e9e0cf')); acc.add('pwood', boxGeo(mid - f / 2, y0 + 0.95, w.c - 0.15, mid + f / 2, y0 + 2.15, w.c + 0.15, '#e9e0cf')); }
        else { acc.add('pwood', boxGeo(w.c - 0.16, y0 + 0.93, op.a, w.c + 0.16, y0 + 0.97, op.b, '#e9e0cf')); acc.add('pwood', boxGeo(w.c - 0.15, y0 + 0.95, mid - f / 2, w.c + 0.15, y0 + 2.15, mid + f / 2, '#e9e0cf')); }
        if (w.ext && w.style === 'house') windows.push({ x: w.axis === 'x' ? mid : w.c, y: y0 + 1.5, z: w.axis === 'x' ? w.c : mid, w: op.b - op.a, axis: w.axis, level: w.level });
      } else if (op.kind === 'g') box(op.a, op.b, y0 + 2.7, y1);
      cur = op.b;
    }
    box(cur, w.b, y0, y1);
    if (w.style === 'fence') { // posts
      for (let s = w.a; s <= w.b; s += 2.5) { if (ops.some((o) => s > o.a - 0.1 && s < o.b + 0.1)) continue; acc.add('siding', w.axis === 'x' ? boxGeo(s - 0.08, y0, w.c - 0.1, s + 0.08, y1 + 0.12, w.c + 0.1, '#cfc9b6') : boxGeo(w.c - 0.1, y0, s - 0.08, w.c + 0.1, y1 + 0.12, s + 0.08, '#cfc9b6')); }
    }
  }

  // ------------------------------------------------------------ floors / ceilings / roof
  const rectSub = (r: { x0: number; z0: number; x1: number; z1: number }, holes: { x0: number; z0: number; x1: number; z1: number }[]) => {
    let list = [r];
    for (const h of holes) {
      const next: typeof list = [];
      for (const q of list) {
        if (h.x1 <= q.x0 || h.x0 >= q.x1 || h.z1 <= q.z0 || h.z0 >= q.z1) { next.push(q); continue; }
        if (h.x0 > q.x0) next.push({ x0: q.x0, z0: q.z0, x1: h.x0, z1: q.z1 });
        if (h.x1 < q.x1) next.push({ x0: h.x1, z0: q.z0, x1: q.x1, z1: q.z1 });
        const mx0 = Math.max(q.x0, h.x0), mx1 = Math.min(q.x1, h.x1);
        if (h.z0 > q.z0) next.push({ x0: mx0, z0: q.z0, x1: mx1, z1: h.z0 });
        if (h.z1 < q.z1) next.push({ x0: mx0, z0: h.z1, x1: mx1, z1: q.z1 });
      }
      list = next;
    }
    return list;
  };
  const holesFor = (level: number) => map.stairs.filter((s) => (LEVEL_Y[s.lvA] > LEVEL_Y[s.lvB] ? s.lvA : s.lvB) === level).map((s) => ({ x0: s.x0, z0: s.z0, x1: s.x1, z1: s.z1 }));
  const floorKey = (r: Room) => (r.floor === 'carpet' ? 'fabric' : r.floor === 'tile' ? 'tile' : r.floor === 'wood' ? 'floor' : 'concrete');
  const foot = { x0: HOUSE.x0, z0: HOUSE.z0, x1: HOUSE.x1, z1: HOUSE.z1 };
  for (const level of [0, 1, 2, 3]) {
    const y = LEVEL_Y[level]; const holes = holesFor(level);
    for (const q of rectSub(foot, holes)) acc.add('plaster', boxGeo(q.x0, y - 0.32, q.z0, q.x1, y - 0.04, q.z1, '#d6cdb8', 0.4));
    for (const r of map.rooms.filter((rr) => rr.level === level)) {
      for (const q of rectSub(r, holes)) acc.add(floorKey(r), boxGeo(q.x0, y - 0.05, q.z0, q.x1, y, q.z1, r.floor === 'carpet' ? r.tint : r.floor === 'tile' ? '#ffffff' : '#e8dcc6', 0.5));
    }
  }
  // roof (gable along z)
  const rl = Math.hypot(15.8, 4.9), ang = Math.atan2(4.9, 15.8);
  for (const sgn of [-1, 1]) {
    const g = boxGeo(-rl / 2, -0.12, -13.4, rl / 2, 0.12, 13.4, '#ffffff', 0.35);
    g.rotateZ(sgn * -ang); g.translate(sgn * 7.9, 8.35, 0); acc.add('roof', g);
  }
  const gable = (z: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-15.3, 6.05, z, 15.3, 6.05, z, 0, 10.6, z], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 6, 0, 3, 3], 2)); g.setIndex(z > 0 ? [0, 1, 2] : [0, 2, 1]); g.computeVertexNormals(); return paint(g, '#b88a58');
  };
  acc.add('siding', gable(12.3)); acc.add('siding', gable(-12.3));
  acc.add('concrete', boxGeo(-9.5, 6, -9.5, -8.3, 10.9, -8.3, '#a8856a'), ); // chimney
  acc.add('pwood', boxGeo(-2.6, 2.75, 12.5, 2.6, 2.85, 14.4, '#8a6a48')); // small porch roof over the front door
  acc.add('pwood', boxGeo(-2.6, 2.4, 12.5, -2.5, 2.85, 14.4, '#8a6a48')); acc.add('pwood', boxGeo(2.5, 2.4, 12.5, 2.6, 2.85, 14.4, '#8a6a48'));

  // ------------------------------------------------------------ props
  const lamps: World['lamps'] = [];
  const dirOf = (f?: string) => ({ E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }[f ?? 'S'] as [number, number]);
  const hideDoorTypes = new Set(['wardrobe', 'cabinet', 'locker']);
  const hideProps = new Map(HIDES.map((h) => [h.id, h]));
  const B = (k: string, cx: number, y0: number, cz: number, sx: number, sh: number, sz: number, c: THREE.ColorRepresentation) => acc.add(k, boxGeo(cx - sx / 2, y0, cz - sz / 2, cx + sx / 2, y0 + sh, cz + sz / 2, c, 0.8));
  const Cy = (k: string, cx: number, y0: number, cz: number, r: number, h: number, c: THREE.ColorRepresentation, seg = 10, r2?: number) => acc.add(k, cylGeo(cx, y0, cz, r, h, c, seg, r2));
  const rng = makeRng(4242);
  const bookCols = ['#a33', '#36a', '#2a6', '#c93', '#639', '#c66', '#3aa'];
  let carProp: Prop | null = null;
  for (const p of map.props) {
    if (p.type === 'car') { carProp = p; continue; }
    const y0 = p.y !== undefined && ['painting', 'pipe', 'toolrack'].includes(p.type) ? (p.level === 1 ? 0 : LEVEL_Y[p.level]) + p.y : (p.level === 1 ? groundY(p.x, p.z) : LEVEL_Y[p.level]);
    const { x, z, w, d, h } = p; const [fx, fz] = dirOf(p.face); const col = p.color ?? '#8a5f3a';
    switch (p.type) {
      case 'bed': B('pwood', x, y0, z, w, 0.35, d, '#6a4a2a'); B('fabric', x, y0 + 0.35, z, w - 0.1, 0.22, d - 0.1, col); B('fabric', x - fx * (w / 2 - 0.35), y0 + 0.57, z - fz * (d / 2 - 0.35), fx ? 0.5 : 0.8, 0.12, fz ? 0.5 : 0.8, '#f1ece0'); B('pwood', x - fx * (w / 2 - 0.05), y0, z - fz * (d / 2 - 0.05), fx ? 0.1 : d, 0.95, fz ? 0.1 : w, '#5a3a22'); break;
      case 'wardrobe': case 'cabinet': case 'locker': case 'trunk': {
        const hv = hideProps.get(p.id ?? '');
        B('pwood', x, y0, z, w, h, d, col);
        B('pflat', x + fx * (w / 2 - 0.005), y0 + 0.08, z + fz * (d / 2 - 0.005), fx ? 0.02 : w - 0.1, h - 0.16, fz ? 0.02 : d - 0.1, '#241810');
        if (!hv || !hideDoorTypes.has(p.type)) B('pwood', x + fx * (w / 2 + 0.01), y0 + 0.05, z + fz * (d / 2 + 0.01), fx ? 0.03 : w - 0.06, h - 0.1, fz ? 0.03 : d - 0.06, col);
        break;
      }
      case 'table': case 'desk': case 'workbench': {
        B('pwood', x, y0 + h - 0.07, z, w, 0.07, d, p.color ?? '#8a5f3a');
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B('pwood', x + lx * (w / 2 - 0.07), y0, z + lz * (d / 2 - 0.07), 0.07, h - 0.07, 0.07, '#5a3a22');
        break;
      }
      case 'chair': B('pwood', x, y0 + 0.42, z, w, 0.06, d, '#7a5230'); for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B('pwood', x + lx * 0.2, y0, z + lz * 0.2, 0.05, 0.42, 0.05, '#5a3a22'); B('pwood', x, y0 + 0.45, z + 0.22, w, 0.5, 0.05, '#7a5230'); break;
      case 'sofa': case 'armchair': B('fabric', x, y0, z, w, 0.4, d, col); B('fabric', x - fx * (w / 2 - 0.15), y0 + 0.4, z - fz * (d / 2 - 0.15), fx ? 0.3 : w, 0.5, fz ? 0.3 : d, col); if (fx) { B('fabric', x, y0 + 0.4, z - d / 2 + 0.12, w, 0.25, 0.24, col); B('fabric', x, y0 + 0.4, z + d / 2 - 0.12, w, 0.25, 0.24, col); } else { B('fabric', x - w / 2 + 0.12, y0 + 0.4, z, 0.24, 0.25, d, col); B('fabric', x + w / 2 - 0.12, y0 + 0.4, z, 0.24, 0.25, d, col); } break;
      case 'shelf': {
        B('pwood', x, y0, z, w, h, d, '#6a4a2a');
        const ox = fx * (w / 2 + 0.02), oz = fz * (d / 2 + 0.02);
        for (let s = 0; s < 5; s++) {
          const sy = y0 + 0.2 + s * ((h - 0.35) / 5);
          B('pflat', x + fx * (w / 2 - 0.1), sy, z + fz * (d / 2 - 0.1), fx ? 0.22 : w - 0.1, 0.03, fz ? 0.22 : d - 0.1, '#3a2814');
          const len = fx ? d : w; const n = Math.floor(len / 0.18);
          for (let b = 0; b < n; b++) { if (rng() < 0.2) continue; const off = -len / 2 + 0.1 + b * (len - 0.2) / Math.max(1, n); const bh = 0.2 + rng() * 0.12; B('pflat', x + (fx ? fx * (w / 2 - 0.1) : off), sy + 0.03, z + (fz ? fz * (d / 2 - 0.1) : off), fx ? 0.18 : 0.12, bh, fz ? 0.18 : 0.12, bookCols[Math.floor(rng() * bookCols.length)]); }
        }
        void ox; void oz; break;
      }
      case 'counter': case 'stove': case 'fridge': case 'washer': case 'sink': case 'tub': case 'toilet': {
        const c = p.type === 'counter' ? '#d9d2bf' : p.type === 'stove' ? '#2f2f33' : '#f1f0ea';
        B('pflat', x, y0, z, w, h, d, c);
        if (p.type === 'counter' || p.type === 'sink') B('pflat', x, y0 + h, z, w + 0.04, 0.05, d + 0.04, '#7a6a58');
        if (p.type === 'stove') for (const [a, b] of [[-0.25, -0.15], [0.25, -0.15], [-0.25, 0.15], [0.25, 0.15]]) Cy('pmetal', x + a * (w > 0.6 ? 1 : 0.5), y0 + h, z + b, 0.1, 0.02, '#111', 10);
        if (p.type === 'washer') B('pflat', x + fx * (w / 2 + 0.005), y0 + 0.4, z + fz * (d / 2 + 0.005), fx ? 0.02 : 0.5, 0.5, fz ? 0.02 : 0.5, '#223');
        if (p.type === 'fridge') B('pmetal', x + fx * (w / 2 + 0.02), y0 + 0.8, z + fz * (d / 2 + 0.02), fx ? 0.04 : 0.05, 0.5, fz ? 0.04 : 0.05, '#999');
        break;
      }
      case 'lamp': Cy('pflat', x, y0, z, 0.1, 0.05, '#4a3a2a'); Cy('pflat', x, y0, z, 0.02, h - 0.3, '#4a3a2a', 6); Cy('emis', x, y0 + h - 0.35, z, 0.22, 0.3, '#ffe2a8', 12, 0.12); lamps.push({ x, y: y0 + h - 0.2, z }); break;
      case 'painting': B('pwood', x, y0, z, w, h, d, '#5a3a22'); B('pflat', x + fx * (w / 2 + 0.005), y0 + 0.08, z + fz * (d / 2 + 0.005), fx ? 0.02 : w - 0.16, h - 0.16, fz ? 0.02 : d - 0.16, ['#6a8fb0', '#b0856a', '#7a9a6a'][Math.floor(rng() * 3)]); break;
      case 'rug': B('fabric', x, y0 + 0.005, z, w, h, d, col); break;
      case 'plant': Cy('pflat', x, y0, z, 0.25, 0.4, '#8a4a2a'); acc.add('pflat', paint(new THREE.IcosahedronGeometry(0.42, 1).translate(x, y0 + 0.85, z), '#3d8a3a')); break;
      case 'globe': Cy('pflat', x, y0, z, 0.2, 0.8, '#5a3a22', 8, 0.05); acc.add('pflat', paint(new THREE.SphereGeometry(0.28, 12, 8).translate(x, y0 + 0.9, z), '#4a7ab0')); break;
      case 'crate': case 'basket': B('pwood', x, y0, z, w, h, d, '#a8844f'); B('pwood', x, y0 + h * 0.45, z, w + 0.03, 0.05, d + 0.03, '#7a5a30'); break;
      case 'barrel': Cy('pwood', x, y0, z, w / 2, h, '#7a5230', 12); Cy('pmetal', x, y0 + 0.2, z, w / 2 + 0.01, 0.04, '#444', 12); Cy('pmetal', x, y0 + h - 0.25, z, w / 2 + 0.01, 0.04, '#444', 12); break;
      case 'hatch': case 'chute': B('pmetal', x, y0 + 0.01, z, w, 0.04, d, '#4a4a48'); B('pflat', x, y0 + 0.05, z, w * 0.2, 0.03, d * 0.2, '#999'); break;
      case 'boiler': Cy('pmetal', x, y0, z, w / 2, h, col, 14); Cy('pmetal', x, y0 + h, z, w / 2 * 0.5, 0.4, '#555', 10); B('pmetal', x + 1.4, y0 + 1.6, z, 1.2, 0.18, 0.18, '#777'); break;
      case 'pipe': B('pmetal', x, y0, z, w, h, d, '#8a7a66'); break;
      case 'divider': B('pflat', x, y0, z, w, h, d, col); for (let i = 0; i < 5; i++) B('pwood', x + (rng() - 0.5) * 0.4, y0 + h, z - 4.5 + i * 2.2, 1.0, 0.5, 0.9, '#a8844f'); break;
      case 'toolrack': B('pwood', x, y0, z, w, h, d, '#7a5a38'); for (let i = 0; i < 8; i++) B('pmetal', x + 0.2, y0 + 0.3 + rng() * 0.9, z - d / 2 + 0.3 + i * (d / 9), 0.06, 0.35, 0.05, '#aaa'); break;
      case 'mannequin': Cy('pflat', x, y0, z, 0.18, 1.0, '#d8c9a8', 8, 0.28); acc.add('pflat', paint(new THREE.SphereGeometry(0.14, 10, 8).translate(x, y0 + 1.5, z), '#d8c9a8')); break;
      case 'tent': { const g = new THREE.ConeGeometry(Math.max(w, d) * 0.75, h, 4); g.rotateY(Math.PI / 4); g.translate(x, y0 + h / 2, z); acc.add('fabric', paint(g, col)); break; }
      case 'firepit': Cy('pflat', x, y0, z, 0.7, 0.2, '#666', 10); Cy('emis', x, y0 + 0.2, z, 0.22, 0.4, '#ff8a2a', 6, 0.02); break;
      case 'pump': B('pmetal', x, y0, z, w, h, d, '#b83a2a'); B('pflat', x, y0 + 0.9, z + 0.42, 0.5, 0.3, 0.02, '#111'); B('pflat', x, y0 + h, z, w + 0.1, 0.1, d + 0.1, '#ddd'); break;
      case 'hay': Cy('pflat', x, y0, z, w / 2, h, '#d4b24a', 10); break;
      case 'bench': B('pwood', x, y0 + 0.42, z, w, 0.07, d, '#8a6a42'); B('pwood', x - w / 2 + 0.15, y0, z, 0.08, 0.42, d, '#5a3a22'); B('pwood', x + w / 2 - 0.15, y0, z, 0.08, 0.42, d, '#5a3a22'); break;
      case 'well': Cy('stone', x, y0, z, 0.8, 0.9, '#a9a595', 12); B('pwood', x - 0.8, y0 + 0.9, z, 0.1, 1.2, 0.1, '#5a3a22'); B('pwood', x + 0.8, y0 + 0.9, z, 0.1, 1.2, 0.1, '#5a3a22'); B('pwood', x, y0 + 2.05, z, 1.9, 0.12, 1.2, '#7a3a2a'); break;
      case 'woodpile': for (let i = 0; i < 3; i++) B('pwood', x, y0 + i * 0.33, z, w, 0.3, d, i % 2 ? '#a8844f' : '#8a6a3a'); break;
      case 'gravestone': B('stone', x, y0, z, w, h, d, '#b0b0a8'); break;
      case 'truck': B('pmetal', x, y0 + 0.4, z, w, 0.8, d, col); B('pmetal', x, y0 + 1.2, z + d * 0.3, w, 0.8, d * 0.35, col); B('glass', x, y0 + 1.25, z + d * 0.32, w + 0.02, 0.5, d * 0.25, '#bcd'); for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) Cy('pflat', x + a * w / 2, y0, z + b * d * 0.32, 0.38, 0.3, '#222', 12); break;
      case 'mattress': break;
      default: B('pwood', x, y0, z, w, h, d, col);
    }
  }
  // hiding-spot doors (animated)
  const hides = new Map<string, HideObj>();
  for (const hs of map.hides) {
    if (!hideDoorTypes.has(map.props.find((p) => p.id === hs.id)?.type ?? '')) continue;
    const p = map.props.find((q) => q.id === hs.id)!; const [fx, fz] = dirOf(hs.face);
    const y0 = p.level === 1 ? groundY(p.x, p.z) : LEVEL_Y[p.level];
    const pivot = new THREE.Group();
    const width = fx ? p.d : p.w;
    const door = new THREE.Mesh(boxGeo(-width / 2 + 0.02, 0.08, 0, width / 2 - 0.02, p.h - 0.1, 0.05, p.color ?? '#7a5230', 0.8), M.pwood);
    door.position.x = width / 2 - 0.02; door.castShadow = true;
    // hinge at one edge of the face
    pivot.position.set(p.x + fx * (p.w / 2 + 0.02), y0, p.z + fz * (p.d / 2 + 0.02));
    pivot.rotation.y = Math.atan2(fx, fz); // door plane normal points along the face direction
    const holder = new THREE.Group(); holder.position.x = -width / 2 + 0.02; holder.add(door); pivot.add(holder);
    root.add(pivot); hides.set(hs.id, { id: hs.id, pivot: holder, open: 0, target: 0, x: hs.cx, z: hs.cz, level: hs.level });
  }
  // dock / bridge decks
  for (const pl of PLATFORMS) {
    acc.add('pwood', boxGeo(pl.x0, pl.y - 0.12, pl.z0, pl.x1, pl.y, pl.z1, '#9a7a52', 0.6));
    for (let x = pl.x0 + 0.5; x <= pl.x1; x += 3) for (const z of [pl.z0 + 0.1, pl.z1 - 0.1]) { acc.add('pwood', boxGeo(x - 0.1, pl.y - 2, z - 0.1, x + 0.1, pl.y + 0.9, z + 0.1, '#5a3a22')); }
  }
  { const sx = streamX(-30); acc.add('pwood', boxGeo(sx - 6.5, 0.2, -31.5, sx + 6.5, 0.35, -28.5, '#9a7a52', 0.6)); for (const z of [-31.4, -28.6]) { acc.add('pwood', boxGeo(sx - 6.5, 0.35, z - 0.05, sx + 6.5, 1.3, z + 0.05, '#7a5a38', 0.6)); for (let x = sx - 6.5; x <= sx + 6.5; x += 2) acc.add('pwood', boxGeo(x - 0.06, 0.35, z - 0.07, x + 0.06, 1.3, z + 0.07, '#5a3a22')); } }
  // windmill + structures' roofs
  const blades = new THREE.Group(); blades.position.set(78, 10.2, -19.2); root.add(blades);
  { const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.6, 11, 8), M.stone as THREE.Material); (tower.material as THREE.MeshStandardMaterial).vertexColors = false; tower.position.set(78, 5.5, -22); tower.castShadow = true; root.add(tower);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2, 1.8, 8), M.roof); cap.position.set(78, 11.9, -22); root.add(cap);
    for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(boxGeo(-0.2, 0.3, -0.05, 0.2, 5.5, 0.05, '#e9dfc9'), M.pflat); b.rotation.z = (i * Math.PI) / 2; blades.add(b); const cross = new THREE.Mesh(boxGeo(-0.06, 0.3, -0.08, 0.06, 5.4, 0.08, '#6a4a2a'), M.pflat); cross.rotation.z = (i * Math.PI) / 2; blades.add(cross); } }
  for (const st of map.structures) {
    if (st.roof === 'none' || st.kind === 'dock' || st.kind === 'windmill') continue;
    const y = groundY(st.x, st.z); const over = 0.5;
    if (st.roof === 'flat') { acc.add('concrete', boxGeo(st.x - st.w / 2 - 0.4, y + st.h, st.z - st.d / 2 - 0.4, st.x + st.w / 2 + 0.4, y + st.h + 0.25, st.z + st.d / 2 + 0.4, '#a8a89c')); // canopy for the gas station
      acc.add('concrete', boxGeo(20, y + 3.9, 60.5, 40, y + 4.2, 69.5, '#cfd2c8')); continue; }
    const rise = st.kind === 'barn' ? 3.4 : 1.6; const run = (st.ridge === 'x' ? st.d : st.w) / 2 + over;
    const len = (st.ridge === 'x' ? st.w : st.d) + over * 2; const a = Math.atan2(rise, run), L = Math.hypot(run, rise);
    for (const s of [-1, 1]) {
      const g = boxGeo(-L / 2, -0.08, -len / 2, L / 2, 0.08, len / 2, st.kind === 'barn' ? '#8a8f94' : '#ffffff', 0.35);
      g.rotateZ(s * -a); g.translate(s * (run / 2), rise / 2 + 0.0, 0);
      if (st.ridge === 'x') g.rotateY(Math.PI / 2);
      g.translate(st.x, y + st.h, st.z); acc.add('roof', g);
    }
  }
  flush(acc);

  // ------------------------------------------------------------ doors
  const doors = new Map<string, DoorObj>(); let garage: DoorObj | null = null;
  const doorGeoCache = new Map<string, THREE.BufferGeometry>();
  const chain = new THREE.Group(); const lock = new THREE.Mesh(boxGeo(-0.12, -0.15, -0.06, 0.12, 0.15, 0.06, '#c9a227'), M.pmetal);
  for (const d of doorsList) {
    const group = new THREE.Group(); const pivot = new THREE.Group();
    const y0 = d.level === 1 && d.kind === 'door' && Math.abs(d.x) > 15 ? groundY(d.x, d.z) : LEVEL_Y[d.level] + (d.level === 1 ? Math.max(0, groundY(d.x, d.z) - 0) * (Math.abs(d.x) > 16 || Math.abs(d.z) > 14 ? 1 : 0) : 0);
    const tall = d.kind === 'garage' ? 2.7 : 2.15, wd = d.w - 0.04;
    const key = `${d.kind}:${wd.toFixed(2)}:${tall}`;
    let g = doorGeoCache.get(key);
    if (!g) {
      const color = d.kind === 'front' ? '#3f6b4a' : d.kind === 'garage' ? '#d9d4c4' : '#9a6c42';
      g = boxGeo(0, 0, -0.05, wd, tall, 0.05, color, 0.7);
      if (d.kind !== 'garage') { const knob = boxGeo(wd - 0.18, 1.0, -0.09, wd - 0.1, 1.08, 0.09, '#d7b46a', 1); g = mergeGeometries([g, knob], false)!; }
      doorGeoCache.set(key, g);
    }
    const mesh = new THREE.Mesh(g, d.kind === 'garage' ? M.plaster : M.pwood); mesh.castShadow = true; mesh.receiveShadow = true;
    pivot.add(mesh); group.add(pivot);
    const a = (d.axis === 'x' ? d.x : d.z) - d.w / 2 + 0.02;
    if (d.axis === 'x') { group.position.set(a, y0, d.z); } else { group.position.set(d.x, y0, a); pivot.rotation.y = -Math.PI / 2; mesh.rotation.y = 0; }
    if (d.axis === 'z') { mesh.rotation.y = 0; }
    group.add(pivot); root.add(group);
    const obj: DoorObj = { id: d.id, kind: d.kind, group, pivot, open: 0, target: 0, axis: d.axis, w: d.w, level: d.level, x: d.x, z: d.z };
    doors.set(d.id, obj); if (d.kind === 'garage') garage = obj;
    if (d.kind === 'front') {
      for (let i = 0; i < 12; i++) { const link = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.02, 6, 10), M.pmetal); link.position.set(0.15 + i * 0.15, 1.1 + Math.sin(i) * 0.03, 0.09); link.rotation.y = i % 2 ? Math.PI / 2 : 0; chain.add(link); }
      lock.position.set(wd * 0.5, 1.05, 0.12); chain.add(lock); pivot.add(chain);
    }
  }
  // wall-hinged doors in vertical walls: orient so closed doors fill the gap
  for (const o of doors.values()) { if (o.axis === 'z') { o.pivot.rotation.y = -Math.PI / 2; } }

  // ------------------------------------------------------------ car (animated group)
  const car = new THREE.Group();
  if (carProp) {
    const cb = (cx: number, y: number, cz: number, sx: number, sy: number, sz: number, c: string, m: THREE.Material = M.pmetal) => { const me = new THREE.Mesh(boxGeo(cx - sx / 2, y, cz - sz / 2, cx + sx / 2, y + sy, cz + sz / 2, c, 1), m); me.castShadow = true; car.add(me); };
    cb(0, 0.35, 0, 1.9, 0.6, 4.5, '#3d7ea6'); cb(0, 0.95, -0.2, 1.7, 0.55, 2.3, '#3d7ea6'); cb(0, 1.0, -0.2, 1.74, 0.45, 2.2, '#bfe2f0', M.glass);
    for (const [a, b] of [[-0.95, -1.4], [0.95, -1.4], [-0.95, 1.4], [0.95, 1.4]]) { const wh = new THREE.Mesh(paint(new THREE.CylinderGeometry(0.38, 0.38, 0.28, 14).rotateZ(Math.PI / 2), '#1b1b1b'), M.pflat); wh.position.set(a, 0.38, b); wh.castShadow = true; car.add(wh); }
    for (const a of [-0.65, 0.65]) { const hl = new THREE.Mesh(boxGeo(a - 0.18, 0.7, 2.23, a + 0.18, 0.85, 2.27, '#fff6d0'), M.emis); car.add(hl); }
    car.position.set(carProp.x, groundY(carProp.x, carProp.z), carProp.z); root.add(car);
  }

  // ------------------------------------------------------------ terrain
  const grassTex = stdMat('grass', T, { color: 0xffffff });
  (grassTex.map as THREE.Texture).repeat.set(1, 1);
  const terrainMat = grassTex; disposables.push(terrainMat);
  const CH = 8, CS = (BOUND * 2 + 14) / CH, ORG = -(BOUND + 7);
  const terrainColor = (x: number, z: number, y: number, slope: number, out: THREE.Color) => {
    const n = (Math.sin(x * 0.21) + Math.sin(z * 0.17) + Math.sin((x + z) * 0.09)) * 0.04;
    out.setRGB(0.5 + n, 0.78 + n * 1.2, 0.34 + n * 0.5);
    if (y > 5) out.lerp(tmpC.setRGB(0.74, 0.86, 0.5), Math.min(1, (y - 5) / 6) * 0.5);
    if (slope > 0.45) out.lerp(tmpC.setRGB(0.62, 0.6, 0.54), Math.min(1, (slope - 0.45) * 2));
    const rd = roadDist(x, z);
    if (rd.d < 0.9 && rd.road) { const k = Math.min(1, (0.9 - rd.d) / 0.9); out.lerp(rd.road.kind === 'gravel' ? tmpC.setRGB(0.78, 0.74, 0.66) : tmpC.setRGB(0.66, 0.5, 0.33), Math.min(1, k * 1.6)); }
    if (y < WATER_Y + 0.25) out.lerp(tmpC.setRGB(0.76, 0.7, 0.5), Math.min(1, (WATER_Y + 0.25 - y) / 0.4));
    if (Math.hypot(x - 14, z - 22) < 4 || Math.hypot(x + 12, z - 26) < 3.5 || Math.hypot(x - 24, z + 20) < 3.5) out.lerp(tmpC.setRGB(0.4, 0.3, 0.2), 0.8);
  };
  const chunkGeo = (cx: number, cz: number, segs: number) => {
    const x0 = ORG + cx * CS, z0 = ORG + cz * CS, st = CS / segs;
    const pos: number[] = [], uv: number[] = [], nor: number[] = [], col: number[] = []; const idx: number[] = [];
    const c = new THREE.Color();
    for (let j = 0; j <= segs; j++) for (let i = 0; i <= segs; i++) {
      const x = x0 + i * st, z = z0 + j * st, y = terrainHeight(x, z);
      const hl = terrainHeight(x - 0.6, z), hr = terrainHeight(x + 0.6, z), hd = terrainHeight(x, z - 0.6), hu = terrainHeight(x, z + 0.6);
      const nv = new THREE.Vector3(hl - hr, 1.2, hd - hu).normalize();
      pos.push(x, y, z); uv.push(x / 7, z / 7); nor.push(nv.x, nv.y, nv.z);
      terrainColor(x, z, y, Math.hypot(hl - hr, hd - hu) / 1.2, c); col.push(c.r, c.g, c.b);
    }
    for (let j = 0; j < segs; j++) for (let i = 0; i < segs; i++) {
      const mx = x0 + (i + 0.5) * st, mz = z0 + (j + 0.5) * st;
      if (mx > HOUSE.x0 - 0.5 && mx < HOUSE.x1 + 0.5 && mz > HOUSE.z0 - 0.5 && mz < HOUSE.z1 + 0.5) continue;
      const a = j * (segs + 1) + i, b = a + 1, c2 = a + segs + 1, d = c2 + 1; idx.push(a, c2, b, b, c2, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    g.computeBoundingSphere(); return g;
  };
  const chunks: { near: THREE.Mesh; far: THREE.Mesh; cx: number; cz: number }[] = [];
  for (let cz = 0; cz < CH; cz++) for (let cx = 0; cx < CH; cx++) {
    const near = new THREE.Mesh(chunkGeo(cx, cz, 26), terrainMat), far = new THREE.Mesh(chunkGeo(cx, cz, 6), terrainMat);
    near.receiveShadow = true; far.receiveShadow = false; far.visible = true; near.visible = false; root.add(near, far);
    disposables.push(near.geometry, far.geometry);
    chunks.push({ near, far, cx: ORG + (cx + 0.5) * CS, cz: ORG + (cz + 0.5) * CS });
  }
  // water
  const waterNormal = stdMat('concrete', 128).normalMap!; waterNormal.repeat.set(30, 30);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(BOUND * 2 + 80, BOUND * 2 + 80).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#3f9fc4', transparent: true, opacity: 0.74, roughness: 0.08, metalness: 0.1, normalMap: waterNormal, normalScale: new THREE.Vector2(0.4, 0.4) }));
  water.position.y = WATER_Y; root.add(water); disposables.push(water.geometry, water.material as THREE.Material);

  // ------------------------------------------------------------ vegetation (instanced)
  const grassCount = Q.grass;
  const gTex = grassBladeTexture();
  const bladeGeo = mergeGeometries([new THREE.PlaneGeometry(0.7, 0.9).translate(0, 0.45, 0), new THREE.PlaneGeometry(0.7, 0.9).translate(0, 0.45, 0).rotateY(Math.PI / 2)], false)!;
  const grassMat = new THREE.MeshStandardMaterial({ map: gTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const uTime = { value: 0 };
  grassMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;\ntransformed.x += sin(uTime * 1.7 + ph) * 0.12 * position.y; transformed.z += cos(uTime * 1.3 + ph) * 0.08 * position.y;\n#endif');
  };
  const grass = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount); grass.frustumCulled = false; grass.receiveShadow = false;
  {
    const r = makeRng(99); const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const c = new THREE.Color(); let n = 0, guard = 0;
    while (n < grassCount && guard++ < grassCount * 6) {
      const near = r() < 0.65; const x = near ? (r() * 2 - 1) * 42 : (r() * 2 - 1) * (BOUND - 4), z = near ? (r() * 2 - 1) * 42 : (r() * 2 - 1) * (BOUND - 4);
      if (x > HOUSE.x0 - 1.2 && x < HOUSE.x1 + 1.2 && z > HOUSE.z0 - 1.2 && z < HOUSE.z1 + 1.2) continue;
      if (roadDist(x, z).d < 1.6) continue; const y = groundY(x, z); if (y < WATER_Y + 0.1 || isDeepWater(x, z)) continue;
      if (map.colliders.some((cl) => false && cl)) continue;
      const s = near ? 0.9 + r() * 0.9 : 0.6 + r() * 0.5;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI); m.compose(new THREE.Vector3(x, y - 0.02, z), q, new THREE.Vector3(s, s * (0.8 + r() * 0.7), s));
      grass.setMatrixAt(n, m); c.setRGB(0.75 + r() * 0.3, 0.85 + r() * 0.2, 0.6 + r() * 0.2); grass.setColorAt(n, c); n++;
    }
    grass.count = n; root.add(grass);
  }
  const treeCount = TREES.length;
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.34, 3.2, 7).translate(0, 1.6, 0), new THREE.MeshStandardMaterial({ color: '#6d4c2f', roughness: 1 }), treeCount);
  const kinds = [new THREE.ConeGeometry(2.1, 5.2, 8).translate(0, 5.2, 0), new THREE.IcosahedronGeometry(2.4, 1).translate(0, 4.6, 0), new THREE.DodecahedronGeometry(2.1, 0).translate(0, 4.4, 0)];
  const foliageMat = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true });
  foliageMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat ph = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.17;\ntransformed.x += sin(uTime * 0.9 + ph) * 0.08 * max(position.y - 3.0, 0.0); transformed.z += cos(uTime * 0.7 + ph) * 0.06 * max(position.y - 3.0, 0.0);\n#endif');
  };
  const fol = kinds.map((g, k) => new THREE.InstancedMesh(g, foliageMat, TREES.filter((t) => t.kind === k).length));
  { const m = new THREE.Matrix4(), c = new THREE.Color(); const cnt = [0, 0, 0]; let ti = 0; const r = makeRng(5);
    for (const t of TREES) {
      const y = groundY(t.x, t.z); m.compose(new THREE.Vector3(t.x, y - 0.1, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6), new THREE.Vector3(t.s, t.s, t.s));
      trunk.setMatrixAt(ti++, m); fol[t.kind].setMatrixAt(cnt[t.kind], m); c.setHSL(0.26 + r() * 0.07, 0.55, 0.32 + r() * 0.1); fol[t.kind].setColorAt(cnt[t.kind]++, c);
    } }
  trunk.castShadow = quality !== 'low'; trunk.frustumCulled = false; root.add(trunk);
  fol.forEach((f) => { f.castShadow = quality !== 'low'; f.frustumCulled = false; root.add(f); });
  void INNER_TREE_COUNT;
  // rocks + boundary cliffs and fence
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: '#8f8c84', roughness: 1, flatShading: true });
  const edgeRocks: { x: number; z: number; s: number }[] = [];
  { const r = makeRng(31); for (let i = 0; i < 90; i++) { const side = i % 4, a = (r() * 2 - 1) * (BOUND + 6); const d = BOUND + 3 + r() * 3; edgeRocks.push({ x: side < 2 ? (side ? d : -d) : a, z: side < 2 ? a : (side === 2 ? -d : d), s: 2.5 + r() * 3.5 }); } }
  const allRocks = [...ROCKS, ...edgeRocks];
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, allRocks.length); rocks.castShadow = true;
  { const m = new THREE.Matrix4(); allRocks.forEach((rk, i) => { m.compose(new THREE.Vector3(rk.x, groundY(rk.x, rk.z) + rk.s * 0.25, rk.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0.3, 1, 0.2).normalize(), i), new THREE.Vector3(rk.s * 0.8, rk.s * 0.6, rk.s * 0.8)); rocks.setMatrixAt(i, m); }); root.add(rocks); }
  { const fa = new Acc(); for (let s = -BOUND; s <= BOUND; s += 6) for (const [x, z, alongX] of [[s, -BOUND - 0.5, true], [s, BOUND + 0.5, true], [-BOUND - 0.5, s, false], [BOUND + 0.5, s, false]] as const) {
      const y = groundY(x, z); fa.add('pwood', alongX ? boxGeo(x - 0.1, y, z - 0.1, x + 0.1, y + 1.5, z + 0.1, '#7a5a38') : boxGeo(x - 0.1, y, z - 0.1, x + 0.1, y + 1.5, z + 0.1, '#7a5a38'));
      fa.add('pwood', alongX ? boxGeo(x, y + 0.5, z - 0.04, x + 6, y + 0.62, z + 0.04, '#9a7a52') : boxGeo(x - 0.04, y + 0.5, z, x + 0.04, y + 0.62, z + 6, '#9a7a52'));
      fa.add('pwood', alongX ? boxGeo(x, y + 1.05, z - 0.04, x + 6, y + 1.17, z + 0.04, '#9a7a52') : boxGeo(x - 0.04, y + 1.05, z, x + 0.04, y + 1.17, z + 6, '#9a7a52')); }
    flush(fa); }

  // ------------------------------------------------------------ sky
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTime, uSun: { value: new THREE.Vector3(-0.5, 0.6, 0.62).normalize() }, uTop: { value: new THREE.Color('#2f78d6') }, uHor: { value: new THREE.Color('#bfe0f5') } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform vec3 uSun; uniform vec3 uTop; uniform vec3 uHor; uniform float uTime;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v+=a*n(p); p*=2.03; a*=0.5; } return v; }
      void main(){
        vec3 d = normalize(vDir); float y = max(d.y, 0.0);
        vec3 col = mix(uHor, uTop, pow(y, 0.55));
        float s = max(dot(d, normalize(uSun)), 0.0);
        col += vec3(1.0,0.86,0.6) * (pow(s, 600.0) * 4.0 + pow(s, 8.0) * 0.28);
        vec2 uv = d.xz / (d.y + 0.25) * 1.6 + vec2(uTime * 0.012, 0.0);
        float c = smoothstep(0.52, 0.82, fbm(uv)) * smoothstep(0.0, 0.18, d.y);
        col = mix(col, vec3(1.0, 0.99, 0.97) * (0.92 + 0.08 * s), c * 0.92);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 24, 16), skyMat); sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

  // ------------------------------------------------------------ lights
  const sunDir = new THREE.Vector3(-0.5, 0.6, 0.62).normalize();
  const sun = new THREE.DirectionalLight('#fff0d2', 3.1);
  sun.castShadow = true; sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 3;
  const sc = sun.shadow.camera; sc.left = -Q.shadowDist; sc.right = Q.shadowDist; sc.top = Q.shadowDist; sc.bottom = -Q.shadowDist; sc.near = 1; sc.far = 220;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight('#bcdcff', '#8a7a58', 1.5); scene.add(hemi);
  const lampLights: THREE.PointLight[] = [];
  for (let i = 0; i < 3; i++) { const pl = new THREE.PointLight('#ffd9a0', 6, 11, 1.6); pl.visible = false; scene.add(pl); lampLights.push(pl); }

  // sunbeams through the sunlit windows
  const beams = new THREE.Group(); root.add(beams);
  const bt = beamTexture();
  const beamMat = new THREE.MeshBasicMaterial({ map: bt, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const light = sunDir.clone().multiplyScalar(-1);
  for (const w of windows) {
    const sunlit = (w.axis === 'x' && w.z > 0) || (w.axis === 'z' && w.x < 0); if (!sunlit) continue;
    const inward = w.axis === 'x' ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(1, 0, 0);
    const L = 3.8; const dirv = light.clone(); const hw = w.w / 2; const along = w.axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    void inward;
    const p0 = new THREE.Vector3(w.x, w.y, w.z); const p1 = p0.clone().addScaledVector(dirv, L / Math.abs(dirv.y) * 0.5);
    const g = new THREE.BufferGeometry(); const v = [p0.clone().addScaledVector(along, -hw), p0.clone().addScaledVector(along, hw), p1.clone().addScaledVector(along, hw), p1.clone().addScaledVector(along, -hw)];
    g.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap((q) => [q.x, q.y, q.z]), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new THREE.Mesh(g, beamMat); mesh.renderOrder = 5; beams.add(mesh); disposables.push(g);
  }
  // dust motes
  const dustN = quality === 'low' ? 80 : 220; const dpos = new Float32Array(dustN * 3);
  for (let i = 0; i < dustN; i++) { dpos[i * 3] = (Math.random() - 0.5) * 24; dpos[i * 3 + 1] = Math.random() * 6; dpos[i * 3 + 2] = (Math.random() - 0.5) * 24; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const dust = new THREE.Points(dg, new THREE.PointsMaterial({ map: radialTexture(), size: 0.07, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, color: '#fff3d6' }));
  dust.frustumCulled = false; scene.add(dust);
  scene.fog = new THREE.Fog('#cfe6f5', 140, 330);

  const tmpV = new THREE.Vector3();
  const world: World = {
    root, doors, hides, car, chain, lock, blades, sun, hemi, lamps, lampLights, windows, garage, beams, sunDir,
    update(dt, time, cam) {
      uTime.value = time;
      sky.position.copy(cam);
      for (const c of chunks) { const d = Math.hypot(c.cx - cam.x, c.cz - cam.z); const near = d < 75; c.near.visible = near; c.far.visible = !near; }
      for (const d of doors.values()) {
        d.open += (d.target - d.open) * Math.min(1, dt * (d.kind === 'garage' ? 3 : 7));
        if (d.kind === 'garage') { d.group.position.y = d.open * 2.6 + LEVEL_Y[1]; }
        else d.pivot.rotation.y = (d.axis === 'z' ? -Math.PI / 2 : 0) + (d.axis === 'z' ? 1 : -1) * d.open * (Math.PI / 2) * 0.95;
      }
      for (const h of hides.values()) { h.open += (h.target - h.open) * Math.min(1, dt * 5); h.pivot.rotation.y = -h.open * 1.8; }
      blades.rotation.z += dt * 0.5;
      water.position.y = WATER_Y + Math.sin(time * 0.8) * 0.01; waterNormal.offset.set(time * 0.01, time * 0.014);
      // dust drifts around the camera
      const arr = dg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < dustN; i++) { arr.setY(i, ((arr.getY(i) + dt * 0.03 * (1 + (i % 3))) % 6)); arr.setX(i, arr.getX(i) + Math.sin(time * 0.3 + i) * dt * 0.02); }
      arr.needsUpdate = true; dust.position.set(cam.x, cam.y - 2.5, cam.z);
      (beamMat as THREE.MeshBasicMaterial).opacity = 0.16 + Math.sin(time * 0.5) * 0.03;
      // pool lamp lights near the camera
      const near = lamps.map((l) => ({ l, d: Math.hypot(l.x - cam.x, l.z - cam.z) + Math.abs(l.y - cam.y) * 2 })).sort((a, b) => a.d - b.d);
      lampLights.forEach((pl, i) => { const n = near[i]; if (n && n.d < 14) { pl.visible = true; pl.position.set(n.l.x, n.l.y, n.l.z); } else pl.visible = false; });
    },
    shadowAt(p) {
      const step = (Q.shadowDist * 2) / Q.shadow;
      tmpV.set(Math.round(p.x / step) * step, Math.round(p.y / step) * step, Math.round(p.z / step) * step);
      sun.target.position.copy(tmpV); sun.position.copy(tmpV).addScaledVector(sunDir, 90); sun.target.updateMatrixWorld();
    },
    dispose() { scene.remove(root, sky, sun, sun.target, hemi, dust, ...lampLights); disposables.forEach((d) => d.dispose()); },
  };
  void FRONT_DOOR_POS; void CAR_POS; void LAKE;
  return world;
}

// ---------------------------------------------------------------- items & traps (pooled by the engine)
export function makeItemMesh(kind: string): THREE.Group {
  const g = new THREE.Group();
  const mat = (c: string, m = 0.5, r = 0.5, e?: string) => { const mm = new THREE.MeshStandardMaterial({ color: c, metalness: m, roughness: r }); if (e) { mm.emissive = new THREE.Color(e); mm.emissiveIntensity = 0.8; } return mm; };
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, rz = 0) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.rotation.set(rx, 0, rz); me.castShadow = true; g.add(me); return me; };
  switch (kind) {
    case 'bolt': add(new THREE.BoxGeometry(0.07, 0.07, 0.8), mat('#c62828', 0.2, 0.6), -0.07, 0.1, 0, 0, 0.2); add(new THREE.BoxGeometry(0.07, 0.07, 0.8), mat('#c62828', 0.2, 0.6), 0.07, 0.1, 0, 0, -0.2); add(new THREE.BoxGeometry(0.14, 0.1, 0.18), mat('#9aa', 0.9, 0.3), 0, 0.12, -0.4); break;
    case 'frontKey': add(new THREE.TorusGeometry(0.1, 0.03, 8, 16), mat('#e0b020', 0.9, 0.3), 0, 0.2, 0.15); add(new THREE.BoxGeometry(0.05, 0.05, 0.4), mat('#e0b020', 0.9, 0.3), 0, 0.2, -0.1); add(new THREE.BoxGeometry(0.1, 0.05, 0.06), mat('#e0b020', 0.9, 0.3), 0.06, 0.2, -0.28); break;
    case 'carKey': add(new THREE.BoxGeometry(0.16, 0.05, 0.28), mat('#1a1a1a', 0.2, 0.5), 0, 0.2, 0.1); add(new THREE.BoxGeometry(0.04, 0.03, 0.3), mat('#c8ccd0', 0.9, 0.3), 0, 0.2, -0.2); add(new THREE.BoxGeometry(0.06, 0.06, 0.04), mat('#d33', 0.1, 0.4, '#d33'), 0, 0.23, 0.1); break;
    case 'fuel': add(new THREE.BoxGeometry(0.34, 0.45, 0.16), mat('#c0392b', 0.3, 0.5), 0, 0.25, 0); add(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8), mat('#222', 0.5, 0.5), 0.08, 0.52, 0); add(new THREE.BoxGeometry(0.1, 0.05, 0.05), mat('#222', 0.5, 0.5), -0.1, 0.5, 0); break;
    case 'freeze': add(new THREE.OctahedronGeometry(0.2, 0), mat('#7fd6ff', 0.1, 0.1, '#3aa8e8'), 0, 0.35, 0).scale.y = 1.5; break;
    case 'flash': add(new THREE.SphereGeometry(0.17, 14, 10), mat('#fff2a0', 0, 0.3, '#ffd23a'), 0, 0.33, 0); add(new THREE.CylinderGeometry(0.07, 0.09, 0.14, 8), mat('#555', 0.8, 0.4), 0, 0.14, 0); break;
    default: add(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat('#999'), 0, 0.2, 0);
  }
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.45, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#fff6c8', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
  ring.position.y = 0.03; g.add(ring);
  return g;
}
export function makeTrapMesh(): THREE.Group {
  const g = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: '#4a4a4e', metalness: 0.8, roughness: 0.4 });
  const rust = new THREE.MeshStandardMaterial({ color: '#8a4a2a', metalness: 0.6, roughness: 0.7 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.52, 0.05, 20), iron); base.position.y = 0.03; g.add(base);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; const sp = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.2, 5), rust); sp.position.set(Math.cos(a) * 0.4, 0.14, Math.sin(a) * 0.4); sp.rotation.z = Math.cos(a) * 0.3; sp.rotation.x = -Math.sin(a) * 0.3; g.add(sp); }
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 12), rust); plate.position.y = 0.07; g.add(plate);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.68, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff5a3a', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
  ring.position.y = 0.02; g.add(ring);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}
