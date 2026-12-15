import { describe, expect, it } from 'vitest';
import { ITEM_KINDS, ROUTE_ITEMS } from '../src/shared/constants';
import { hasLOS } from '../src/shared/collision';
import { CAR_POS, EXITS, HUNTER_SPAWNS, getMap } from '../src/shared/map';
import { distancesFrom, findPath, nearestNode } from '../src/shared/nav';
import { makeRng } from '../src/shared/rng';
import { getWorld, pickSpawns, rollItems } from '../src/shared/world';

const w = getWorld();

describe('map validator', () => {
  it('has a connected navigation graph covering spawn, item, hiding, passage and exit points', () => {
    expect(w.spawns.length).toBeGreaterThanOrEqual(20);
    expect(w.items.length).toBeGreaterThanOrEqual(30);
    const reach = distancesFrom(w.nav, w.hunterNodes[0], true).dist;
    for (const p of [...w.spawns, ...w.items]) { expect(w.comp[p.node]).toBe(w.main); expect(isFinite(reach[p.node])).toBe(true); }
    for (const h of getMap().hides) {
      const n = nearestNode(w.nav, h.stand.x, h.stand.z, h.level, 2.6);
      expect(n, h.id).toBeGreaterThanOrEqual(0); expect(isFinite(reach[n]), h.id).toBe(true);
    }
    for (const p of getMap().passages) for (const e of [p.a, p.b]) {
      const n = nearestNode(w.nav, e.x, e.z, e.level, 2.6);
      expect(n, p.id).toBeGreaterThanOrEqual(0); expect(isFinite(reach[n])).toBe(true);
    }
    for (const [x, z] of [[EXITS.front.x, EXITS.front.z - 1], [CAR_POS.x - 2.2, CAR_POS.z]]) {
      const n = nearestNode(w.nav, x, z, 1, 3); expect(n).toBeGreaterThanOrEqual(0); expect(isFinite(reach[n])).toBe(true);
    }
  });
  it('connects all floors for hunters without survivor-only passages', () => {
    const hall = nearestNode(w.nav, -2.6, 8.5, 1, 3);
    for (const [x, z, lv] of [[-6, 6, 2], [9, 5, 0], [6, 2, 3], [-8, -9, 2], [-10, 7, 0]] as const) {
      const n = nearestNode(w.nav, x, z, lv, 3);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(findPath(w.nav, hall, n, false), `${lv}:${x},${z}`).not.toBeNull();
    }
  });
  it('spawn points satisfy the distance/LOS constraints from the hunter start for every seed', () => {
    for (let s = 0; s < 150; s++) {
      const hp = HUNTER_SPAWNS.map((h) => ({ x: h.x, z: h.z, level: h.level }));
      const picks = pickSpawns(w, makeRng(s), hp, 3);
      expect(new Set(picks.map((p) => p.zone)).size).toBe(3);
      for (const p of picks) {
        for (let i = 0; i < hp.length; i++) expect(w.hunterDist[i][p.node]).toBeGreaterThanOrEqual(30);
        for (const h of hp) if (h.level === p.level) expect(hasLOS(h.x, h.z, p.x, p.z, p.level, () => true)).toBe(false);
      }
    }
  });
  it('walls block line of sight, and closed doors block until opened', () => {
    expect(hasLOS(-3, 4.5, -7, 4.5, 1)).toBe(false);
    expect(hasLOS(-3, 7, -7, 7, 1, () => false)).toBe(false);
    expect(hasLOS(-3, 7, -7, 7, 1, () => true)).toBe(true);
  });
});

describe('item randomization', () => {
  it('always places all essential items at reachable points; route partners never share a zone', () => {
    for (let s = 0; s < 300; s++) {
      const { essentials, bonus } = rollItems(w, makeRng(s * 7 + 1));
      expect(essentials.map((e) => e.kind).sort()).toEqual([...ITEM_KINDS].sort());
      expect(new Set([...essentials, ...bonus].map((e) => e.pt)).size).toBe(essentials.length + bonus.length);
      for (const e of essentials) expect(w.comp[e.pt.node]).toBe(w.main);
      for (const route of Object.values(ROUTE_ITEMS)) {
        const zs = route.map((k) => essentials.find((e) => e.kind === k)!.pt.zone);
        expect(new Set(zs).size).toBe(2);
      }
    }
  });
});
