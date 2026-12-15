'use client';
// Procedural PBR texture sets (albedo + normal + roughness) generated on canvases. Tileable.
// Replace by loading licensed CC0 textures: see README "Replacing assets".
import * as THREE from 'three';

export type TexKind = 'grass' | 'wood' | 'floor' | 'wallpaper' | 'plaster' | 'concrete' | 'shingle' | 'dirt' | 'fabric' | 'stone' | 'tile';
export interface TexSet { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture }

function hash(x: number, y: number, s: number) { let h = (x * 374761393 + y * 668265263 + s * 144665) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
/** Tileable value noise with integer period. */
function tn(x: number, y: number, per: number, seed: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (a: number, b: number) => hash(((a % per) + per) % per, ((b % per) + per) % per, seed);
  const a = h(x0, y0), b = h(x0 + 1, y0), c = h(x0, y0 + 1), d = h(x0 + 1, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x: number, y: number, per: number, seed: number) {
  return tn(x, y, per, seed) * 0.55 + tn(x * 2, y * 2, per * 2, seed + 1) * 0.3 + tn(x * 4, y * 4, per * 4, seed + 2) * 0.15;
}
type Px = (u: number, v: number, n: number) => [number, number, number, number]; // u,v in 0..1 -> r,g,b (0..255), height 0..1

const GEN: Record<TexKind, Px> = {
  grass: (u, v) => { const n = fbm(u * 16, v * 16, 16, 1), b = tn(u * 64, v * 64, 64, 9); return [60 + n * 60 + b * 30, 120 + n * 70 + b * 40, 40 + n * 30, 0.4 + b * 0.6]; },
  dirt: (u, v) => { const n = fbm(u * 12, v * 12, 12, 3), p = tn(u * 48, v * 48, 48, 4); return [120 + n * 60 + p * 30, 92 + n * 45 + p * 20, 62 + n * 30, 0.3 + p * 0.7]; },
  wood: (u, v) => { // vertical siding boards
    const pw = 0.125, idx = Math.floor(u / pw), fu = (u % pw) / pw; const tone = 0.85 + hash(idx, 0, 5) * 0.3;
    const grain = tn(u * 6, v * 90, 6, 7 + idx % 3) * 0.2; const gap = fu < 0.05 || fu > 0.97 ? 0.45 : 1;
    return [150 * tone * gap + grain * 60, 112 * tone * gap + grain * 45, 76 * tone * gap + grain * 30, gap < 1 ? 0 : 0.6 + grain];
  },
  floor: (u, v) => { // horizontal planks, worn
    const pw = 0.125, idx = Math.floor(v / pw), fv = (v % pw) / pw; const tone = 0.8 + hash(idx, 1, 6) * 0.35; const off = hash(idx, 2, 3);
    const grain = tn((u + off) * 90, v * 6, 90, 8) * 0.25; const gap = fv < 0.06 ? 0.4 : 1; const wear = fbm(u * 8, v * 8, 8, 11) * 0.3;
    return [165 * tone * gap - wear * 60 + grain * 50, 120 * tone * gap - wear * 50 + grain * 35, 78 * tone * gap - wear * 35 + grain * 22, gap < 1 ? 0 : 0.6 + grain];
  },
  wallpaper: (u, v) => {
    const stripe = Math.floor(u * 8) % 2; const fl = tn(u * 32, v * 32, 32, 13) > 0.78 ? 1 : 0; const wear = fbm(u * 6, v * 6, 6, 15);
    const base = 218 - wear * 36 - stripe * 10 - fl * 16;
    return [base, base - 8 + stripe * 4, base - 30 - wear * 12, 0.5 + fl * 0.2];
  },
  plaster: (u, v) => { const n = fbm(u * 10, v * 10, 10, 17), c = tn(u * 50, v * 50, 50, 18); return [214 - n * 40 - c * 12, 208 - n * 40 - c * 12, 196 - n * 38 - c * 10, 0.45 + c * 0.4]; },
  concrete: (u, v) => { const n = fbm(u * 10, v * 10, 10, 19), c = tn(u * 80, v * 80, 80, 20); return [158 + n * 40 - c * 20, 156 + n * 40 - c * 20, 150 + n * 38 - c * 18, 0.4 + c * 0.5]; },
  stone: (u, v) => { const bx = Math.floor(u * 4), by = Math.floor(v * 8), fu = (u * 4) % 1, fv = (v * 8) % 1; const g = fu < 0.04 || fv < 0.07 ? 0.55 : 1; const n = fbm(u * 12, v * 12, 12, 21); const t = 0.8 + hash(bx, by, 4) * 0.3; return [175 * g * t + n * 25, 170 * g * t + n * 25, 158 * g * t + n * 20, g < 1 ? 0 : 0.5 + n * 0.4]; },
  shingle: (u, v) => { const row = Math.floor(v * 10), fv = (v * 10) % 1, off = row % 2 ? 0.5 : 0; const col = Math.floor((u * 8 + off)); const fu = (u * 8 + off) % 1; const t = 0.75 + hash(col, row, 22) * 0.5; const e = fv > 0.88 || fu < 0.05 ? 0.6 : 1; return [150 * t * e, 76 * t * e, 58 * t * e, e < 1 ? 0.1 : 0.6 + fv * 0.4]; },
  fabric: (u, v) => { const w = (Math.floor(u * 64) + Math.floor(v * 64)) % 2; const n = fbm(u * 6, v * 6, 6, 23); return [190 - n * 30 + w * 8, 190 - n * 30 + w * 8, 190 - n * 30 + w * 8, 0.5 + w * 0.2]; },
  tile: (u, v) => { const fu = (u * 8) % 1, fv = (v * 8) % 1; const g = fu < 0.05 || fv < 0.05 ? 0.6 : 1; const n = fbm(u * 8, v * 8, 8, 24); const chk = (Math.floor(u * 8) + Math.floor(v * 8)) % 2; return [(chk ? 235 : 205) * g - n * 28, (chk ? 238 : 210) * g - n * 28, (chk ? 232 : 205) * g - n * 28, g < 1 ? 0 : 0.7]; },
};

const cache = new Map<string, TexSet>();
export function makeTexSet(kind: TexKind, size: number): TexSet {
  const key = `${kind}:${size}`;
  const hit = cache.get(key); if (hit) return hit;
  const alb = document.createElement('canvas'), nrm = document.createElement('canvas'), rgh = document.createElement('canvas');
  alb.width = alb.height = nrm.width = nrm.height = rgh.width = rgh.height = size;
  const a = alb.getContext('2d')!, n = nrm.getContext('2d')!, r = rgh.getContext('2d')!;
  const ai = a.createImageData(size, size), ni = n.createImageData(size, size), ri = r.createImageData(size, size);
  const H = new Float32Array(size * size); const gen = GEN[kind];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [R, G, B, h] = gen(x / size, y / size, 0); const i = (y * size + x) * 4;
    ai.data[i] = Math.max(0, Math.min(255, R)); ai.data[i + 1] = Math.max(0, Math.min(255, G)); ai.data[i + 2] = Math.max(0, Math.min(255, B)); ai.data[i + 3] = 255;
    H[y * size + x] = h;
    const rough = Math.max(0, Math.min(255, 170 + (1 - h) * 70 - (kind === 'tile' ? 70 : 0)));
    ri.data[i] = ri.data[i + 1] = ri.data[i + 2] = rough; ri.data[i + 3] = 255;
  }
  const str = kind === 'grass' ? 2.2 : 3.5;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hx = H[y * size + ((x + 1) % size)] - H[y * size + ((x + size - 1) % size)], hy = H[((y + 1) % size) * size + x] - H[((y + size - 1) % size) * size + x];
    const nx = -hx * str, ny = -hy * str, nz = 1, l = Math.hypot(nx, ny, nz); const i = (y * size + x) * 4;
    ni.data[i] = (nx / l * 0.5 + 0.5) * 255; ni.data[i + 1] = (ny / l * 0.5 + 0.5) * 255; ni.data[i + 2] = (nz / l * 0.5 + 0.5) * 255; ni.data[i + 3] = 255;
  }
  a.putImageData(ai, 0, 0); n.putImageData(ni, 0, 0); r.putImageData(ri, 0, 0);
  const mk = (c: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; return t; };
  const set = { map: mk(alb, true), normalMap: mk(nrm, false), roughnessMap: mk(rgh, false) };
  cache.set(key, set);
  return set;
}

export function stdMat(kind: TexKind, size: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const s = makeTexSet(kind, size);
  return new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap, roughness: 1, metalness: 0, vertexColors: true, ...opts });
}

export function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)'): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function beamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 16; c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, 'rgba(255,240,200,0.9)'); gr.addColorStop(1, 'rgba(255,240,200,0)'); g.fillStyle = gr; g.fillRect(0, 0, 16, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function grassBladeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 128);
  for (let i = 0; i < 9; i++) {
    const x = 8 + i * 6 + (Math.random() - 0.5) * 4, h = 70 + Math.random() * 56, lean = (Math.random() - 0.5) * 18;
    const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, '#3d6b22'); gr.addColorStop(1, '#a8d65c');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - 3, 128); g.quadraticCurveTo(x, 128 - h * 0.6, x + lean, 128 - h); g.quadraticCurveTo(x + 2, 128 - h * 0.6, x + 3, 128); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function labelTexture(text: string, bg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96; const g = c.getContext('2d')!;
  g.fillStyle = bg; g.beginPath(); g.roundRect(4, 4, 248, 88, 22); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 30px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 50, 232);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
