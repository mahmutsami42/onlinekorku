import { getWorld, pickSpawns } from '../src/shared/world';
import { makeRng } from '../src/shared/rng';
import { HUNTER_SPAWNS, SURVIVOR_SPAWNS, ITEM_SPAWNS } from '../src/shared/map';
const t = Date.now();
const w = getWorld();
console.log('build ms', Date.now() - t, 'nodes', w.nav.x.length, 'colliders', w.map.colliders.length);
const counts = new Map<number, number>(); for (const c of w.comp) counts.set(c, (counts.get(c) ?? 0) + 1);
console.log('components', [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8), 'main', w.main);
console.log('spawns', w.spawns.length, '/', SURVIVOR_SPAWNS.length, 'items', w.items.length, '/', ITEM_SPAWNS.length);
console.log('dropped spawns', SURVIVOR_SPAWNS.filter(s => !w.spawns.some(q => q.zone === s.zone && Math.hypot(q.x - s.x, q.z - s.z) < 3.6)).map(s => s.zone));
console.log('dropped items', ITEM_SPAWNS.filter(s => !w.items.some(q => q.zone === s.zone && Math.hypot(q.x - s.x, q.z - s.z) < 3.6)).map(s => s.zone + '@' + s.x + ',' + s.z));
console.log('hunter nodes', w.hunterNodes, w.hunterNodes.map(n => w.comp[n]));
for (const s of w.spawns) console.log(s.zone, s.level, w.hunterDist[0][s.node].toFixed(0));
const hs = HUNTER_SPAWNS.map(h => ({ x: h.x, z: h.z, level: h.level }));
try { console.log(pickSpawns(w, makeRng(1), hs, 3).map(s => s.zone)); } catch (e) { console.log(String(e)); }
// reachability of key points
import { nearestNode } from '../src/shared/nav';
import { EXITS, CAR_POS } from '../src/shared/map';
for (const [n,x,z] of [['front',0,13.5],['car',8,7.4],['bookshelfB',-3.5,-10.8]] as const) { const nn = nearestNode(w.nav,x,z,1,5); console.log(n, nn, nn>=0? w.hunterDist[0][nn]:null); }
for (const h of w.map.hides) { const nn = nearestNode(w.nav,h.stand.x,h.stand.z,h.level,1.2); console.log(h.id, nn, nn>=0 && w.comp[nn]===w.main); }
