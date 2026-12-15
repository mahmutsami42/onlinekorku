// Builds the full 3D world and all avatars in Node (canvas stubbed, no WebGL) to catch runtime construction errors.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';

beforeAll(() => {
  const grad = { addColorStop() {} };
  const ctx: Record<string, unknown> = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData() {}, fillRect() {}, clearRect() {},
    createRadialGradient: () => grad, createLinearGradient: () => grad, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, fill() {}, stroke() {}, roundRect() {}, fillText() {},
  };
  (globalThis as unknown as { document: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
});

describe('client scene construction', () => {
  it('builds the world from the shared map for every quality preset', async () => {
    const { buildWorld } = await import('../src/client/game/world');
    for (const q of ['low', 'medium', 'high'] as const) {
      const scene = new THREE.Scene();
      const w = buildWorld(scene, q);
      expect(w.doors.size).toBeGreaterThan(25);
      expect(w.hides.size).toBeGreaterThanOrEqual(8);
      expect(w.windows.length).toBeGreaterThan(8);
      w.update(0.016, 1, new THREE.Vector3(0, 1.6, 8));
      w.shadowAt(new THREE.Vector3(0, 1.6, 8));
      let meshes = 0; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
      expect(meshes).toBeGreaterThan(100);
      w.dispose();
    }
  });
  it('builds avatars, plays every animation state, and builds first-person arms', async () => {
    const { createAvatar, FpArms } = await import('../src/client/game/avatars');
    for (const [kind, slot] of [['survivor', 0], ['survivor', 1], ['survivor', 2], ['survivor', 3], ['warden', 0], ['raven', 0]] as const) {
      const av = createAvatar(kind, slot);
      for (const anim of ['', 'attack', 'stunned', 'trap', 'door', 'pickup', 'use', 'hide', 'crawl', 'respawn']) {
        for (let i = 0; i < 6; i++) av.update(0.05, { speed: i * 1.2, stealth: i % 2 === 0, anim, frozen: i === 3, blind: i === 4, buff: i === 5 ? 0.5 : 3, hide: 0, alive: true, time: i, slow: false });
      }
      expect(av.root.children.length).toBeGreaterThan(2);
      const fp = new FpArms(kind !== 'survivor', kind, slot); fp.update(0.016, 3, true, true, false);
    }
  });
  it('item and trap meshes build', async () => {
    const { makeItemMesh, makeTrapMesh } = await import('../src/client/game/world');
    for (const k of ['bolt', 'frontKey', 'fuel', 'carKey', 'freeze', 'flash']) expect(makeItemMesh(k).children.length).toBeGreaterThan(1);
    expect(makeTrapMesh().children.length).toBeGreaterThan(5);
  });
});
describe('string table', () => {
  it('every UI string key used in src/client exists', async () => {
    const { tr } = await import('../src/shared/strings');
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : []; });
    const missing = new Set<string>();
    for (const f of walk('src/client')) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)) if (!(m[1] in tr)) missing.add(`${f}: ${m[1]}`);
    expect([...missing]).toEqual([]);
  });
});
