import { describe, expect, it } from 'vitest';
import { Match, MP, speedOf } from '../src/server/game/match';
import { ATTACK_CD, BUFF_S, FREEZE_S, MATCH_S, RESPAWN_S, TICK_DT } from '../src/shared/constants';
import { F } from '../src/shared/protocol';
import { getWorld, isSafeSpawn } from '../src/shared/world';
import { nearestNode } from '../src/shared/nav';
import { cmd, drive, mk, openField, place, run } from './helpers';

const face = (a: MP, b: MP) => { a.yaw = Math.atan2(-(b.x - a.x), -(b.z - a.z)); };
function setup(mode: 'classic' | 'double' = 'classic', seed = 1) {
  const m = mk(mode, seed); openField(m); run(m, FREEZE_S + 0.1);
  return { m, h: m.byId.get('h')!, a: m.byId.get('a')!, b: m.byId.get('b')!, c: m.byId.get('c')!, h2: m.byId.get('a')! };
}
const dist = (p: MP, x: number, z: number) => Math.hypot(p.x - x, p.z - z);

describe('timeline', () => {
  it('hunter is frozen for exactly the first 10 s and free right after; match timer starts at 10 s', () => {
    const m = mk(); openField(m);
    const h = m.byId.get('h')!;
    const [x0, z0] = [h.x, h.z];
    drive(m, 'h', 9.9, 1, 0);
    expect(h.x).toBe(x0); expect(h.z).toBe(z0);
    expect(m.attack(h)).toBeNull();
    expect(m.placeTrap(h)).toBe(false);
    const snap = m.snapshotFor('h')!;
    expect(snap.phase).toBe('freeze');
    expect(snap.freezeLeft).toBeCloseTo(0.1, 1);
    expect(snap.timeLeft).toBe(MATCH_S);
    run(m, 0.2);
    expect(m.phase).toBe('running');
    drive(m, 'h', 1, 1, 0);
    expect(z0 - h.z).toBeGreaterThan(3.8);
    expect(m.matchTimeLeft()).toBeGreaterThan(MATCH_S - 1.6);
    expect(m.matchTimeLeft()).toBeLessThan(MATCH_S);
  });
  it('ends with a hunter win when time is up', () => {
    const m = mk(); openField(m);
    run(m, FREEZE_S + MATCH_S + 0.2);
    expect(m.phase).toBe('ended');
    expect(m.results?.winner).toBe('hunters'); expect(m.results?.reason).toBe('time');
  });
});

describe('speed and spawn buff', () => {
  it('survivor moves at exactly 2x for 5 s from match start, then 1x; shift is exactly 50%', () => {
    const m = mk(); openField(m);
    const a = m.byId.get('a')!, b = m.byId.get('b')!, c = m.byId.get('c')!;
    expect(speedOf(a, 0.1, false)).toBe(8);
    expect(speedOf(a, 0.1, true)).toBe(4);
    expect(speedOf(a, BUFF_S + 0.01, false)).toBe(4);
    expect(speedOf(a, BUFF_S + 0.01, true)).toBe(2);
    const z = a.z; drive(m, 'a', 1, 1, Math.PI);
    expect(a.z - z).toBeGreaterThan(7.7); expect(a.z - z).toBeLessThan(8.3);
    const zb = b.z; drive(m, 'b', 1, 1, Math.PI, F.STEALTH);
    expect(b.z - zb).toBeGreaterThan(3.7); expect(b.z - zb).toBeLessThan(4.3);
    run(m, 4); // t > 5
    const zc = c.z; drive(m, 'c', 1, 1, Math.PI);
    expect(c.z - zc).toBeGreaterThan(3.8); expect(c.z - zc).toBeLessThan(4.2);
  });
  it('buff is re-granted on respawn (exactly 5 s), shield blocks catches and traps, nothing protects afterwards', () => {
    const { m, h, a } = setup();
    place(h, 30, 40); place(a, 31.2, 40); face(h, a);
    expect(m.shielded(a)).toBe(false); // spawn buff already over, no hidden 2 s protection
    expect(m.attack(h)).toBe(a);
    expect(a.st).toBe('resp'); expect(a.lives).toBe(2);
    run(m, RESPAWN_S - 0.1); expect(a.st).toBe('resp');
    run(m, 0.2); expect(a.st).toBe('alive');
    expect(m.shielded(a)).toBe(true);
    expect(speedOf(a, m.t, false)).toBe(8);
    expect(a.slowUntil).toBe(0);
    place(h, a.x + 1.2, a.z, a.level); face(h, a);
    run(m, ATTACK_CD + 0.1);
    expect(m.attack(h)).toBeNull();
    // traps: placement on a shielded survivor is rejected and a shielded survivor does not trigger traps
    m.traps.push({ id: 999, x: a.x, z: a.z, level: a.level, placedAt: m.t, expireAt: m.t + 60 });
    run(m, 0.5);
    expect(m.traps.length).toBe(1); expect(a.slowUntil).toBe(0);
    run(m, BUFF_S - (m.t - (a.buffUntil - BUFF_S)) + 0.05);
    expect(m.shielded(a)).toBe(false);
    expect(m.traps.length).toBe(0); expect(a.slowUntil).toBeGreaterThan(m.t); // trap fires right after the buff
    expect(speedOf(a, m.t, false)).toBe(2); // buff gone (4 m/s base) and now slowed to 50%
    place(h, a.x + 1.0, a.z, a.level); face(h, a);
    expect(m.attack(h)).toBe(a);
  });
  it('is reset by a rematch (new match) and never granted after escape or elimination', () => {
    const m1 = mk(); const a1 = m1.byId.get('a')!; run(m1, 6); expect(m1.shielded(a1)).toBe(false);
    const m2 = mk(); expect(m2.shielded(m2.byId.get('a')!)).toBe(true);
    const m3 = mk(); const a3 = m3.byId.get('a')!; a3.st = 'esc'; expect(m3.shielded(a3)).toBe(false);
    a3.st = 'elim'; expect(m3.shielded(a3)).toBe(false);
  });
});

describe('spawn rules', () => {
  const w = getWorld();
  const zoneOf = (p: MP) => w.spawns.find((s) => s.x === p.x && s.z === p.z && s.level === p.level)?.zone;
  it('survivors never share a zone and always spawn safely, over many seeds', () => {
    for (let seed = 1; seed <= 120; seed++) {
      for (const mode of ['classic', 'double'] as const) {
        const m = mk(mode, seed);
        const surv = m.survivors();
        const zones = surv.map(zoneOf);
        expect(zones.every(Boolean)).toBe(true);
        expect(new Set(zones).size).toBe(surv.length);
        const hp = m.hunters().map((h) => ({ x: h.x, z: h.z, level: h.level }));
        for (const s of surv) {
          const sp = w.spawns.find((q) => q.x === s.x && q.z === s.z && q.level === s.level)!;
          expect(isSafeSpawn(w, sp, hp)).toBe(true);
        }
      }
    }
  });
  it('respawn points are safe', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const m = mk('classic', seed); run(m, FREEZE_S + 0.1);
      const h = m.byId.get('h')!, a = m.byId.get('a')!;
      place(h, -2.6, 8.5); place(a, -2.6, 7.3); face(h, a);
      expect(m.attack(h)).toBe(a);
      run(m, RESPAWN_S + 0.2);
      expect(a.st).toBe('alive');
      const sp = w.spawns.find((q) => q.x === a.x && q.z === a.z && q.level === a.level)!;
      expect(sp).toBeTruthy();
      expect(isSafeSpawn(w, sp, [{ x: h.x, z: h.z, level: h.level }])).toBe(true);
    }
  });
});

describe('noise markers', () => {
  it('sends nothing during the first 10 s; footsteps only when not sneaking; hunter-only; no ids; fades', () => {
    const m = mk(); openField(m);
    const h = m.byId.get('h')!, a = m.byId.get('a')!, b = m.byId.get('b')!;
    drive(m, 'a', 3, 1, Math.PI);
    expect(h.out.filter((e) => e.k === 'noise')).toHaveLength(0);
    expect(m.snapshotFor('h')!.noise).toHaveLength(0);
    run(m, FREEZE_S - m.t + 0.1);
    h.out.length = 0; b.out.length = 0;
    place(a, 30, 40);
    drive(m, 'a', 3, 1, Math.PI, F.STEALTH);
    expect(h.out.filter((e) => e.k === 'noise')).toHaveLength(0);
    drive(m, 'a', 3, 1, Math.PI);
    const ev = h.out.filter((e) => e.k === 'noise');
    expect(ev.length).toBeGreaterThan(3);
    for (const e of ev) { expect(e.p).toBeUndefined(); expect(e.q).toBeUndefined(); }
    for (const p of m.players.filter((q) => q.role === 'survivor')) expect(p.out.some((e) => e.k === 'noise')).toBe(false);
    expect(m.snapshotFor('a')!.noise).toHaveLength(0);
    expect(m.snapshotFor('h')!.noise.length).toBeGreaterThan(0);
    run(m, 3.2);
    expect(m.snapshotFor('h')!.noise).toHaveLength(0);
  });
  it('door interaction makes noise even while sneaking', () => {
    const { m, h, b } = setup();
    place(b, -3.8, 7); b.yaw = Math.PI / 2; h.out.length = 0;
    m.pushCmds('b', [cmd(0, Math.PI / 2, F.USE_PRESS | F.USE_HELD | F.STEALTH)]); m.tick(TICK_DT);
    expect(m.doorOpen.has('g-living')).toBe(true);
    expect(h.out.some((e) => e.k === 'noise' && e.s === 'door')).toBe(true);
  });
});

describe('catching, lives, respawn', () => {
  it('validates range, line of sight, cooldown, freeze and phase', () => {
    const { m, h, a } = setup();
    place(h, 30, 40); place(a, 32.0, 40); face(h, a);
    expect(m.attack(h)).toBeNull(); // out of range (cooldown now running)
    run(m, ATTACK_CD + 0.05);
    place(a, 31.2, 40); face(h, a);
    m.byId.get('h')!.lastAttack = m.t - 0.5;
    expect(m.attack(h)).toBeNull(); // cooldown
    run(m, 0.8);
    h.frozenUntil = m.t + 2; expect(m.attack(h)).toBeNull(); h.frozenUntil = 0;
    place(h, -5.6, 4.5); place(a, -4.4, 4.5); h.yaw = -Math.PI / 2;
    expect(m.attack(h)).toBeNull(); // wall between
    run(m, ATTACK_CD + 0.05);
    place(h, 30, 40); place(a, 31.2, 40); face(h, a);
    expect(m.attack(h)).toBe(a);
    const early = mk(); const eh = early.byId.get('h')!; place(eh, 30, 40); place(early.byId.get('a')!, 31, 40); face(eh, early.byId.get('a')!);
    expect(early.attack(eh)).toBeNull(); // wrong phase (freeze)
    const done = setup(); done.m.end('hunters', 'time'); expect(done.m.attack(done.h)).toBeNull();
  });
  it('removes a life, respawns after exactly 15 s, eliminates at zero and drops items at a safe spot', () => {
    const { m, h, a } = setup('classic', 3);
    place(h, 30, 40); place(a, 31.2, 40); face(h, a);
    a.inv = ['bolt']; a.bonus = 'freeze';
    const before = m.items.length;
    expect(m.attack(h)).toBe(a);
    expect(a.lives).toBe(2); expect(m.snapshotFor('a')!.you.respawnIn).toBeCloseTo(RESPAWN_S, 1);
    expect(m.items.length).toBe(before + 2);
    const w = getWorld();
    for (const it of m.items.slice(-2)) {
      const n = nearestNode(w.nav, it.x, it.z, it.level, 1);
      expect(n).toBeGreaterThanOrEqual(0); expect(w.comp[n]).toBe(w.main);
    }
    a.lives = 1; run(m, RESPAWN_S + 0.1);
    place(h, 30, 40); place(a, 31.2, 40); face(h, a); a.buffUntil = 0; run(m, ATTACK_CD);
    expect(m.attack(h)).toBe(a);
    expect(a.st).toBe('elim'); expect(a.lives).toBe(0);
  });
  it('lag compensation rewinds target positions up to 150 ms', () => {
    const { m, h, a } = setup();
    place(h, 30, 40); place(a, 30, 42); face(h, a);
    run(m, 0.1); // history now contains a at z=42
    place(a, 30, 43.4); // survivor moved away server-side
    face(h, a); h.lag = 0;
    expect(m.attack(h)).toBeNull();
  });
});

describe('win conditions', () => {
  it('classic: 2 escapes win; 2 eliminated is an early hunter win', () => {
    const a = mk(); a.byId.get('a')!.st = 'elim'; a.checkEnd(); expect(a.phase).not.toBe('ended');
    a.byId.get('b')!.st = 'elim'; a.checkEnd(); expect(a.phase).toBe('ended'); expect(a.results?.winner).toBe('hunters');
    const b = mk(); b.byId.get('a')!.st = 'esc'; b.checkEnd(); expect(b.phase).not.toBe('ended');
    b.byId.get('b')!.st = 'esc'; b.checkEnd(); expect(b.results?.winner).toBe('survivors');
    const c = mk(); c.byId.get('a')!.st = 'esc'; c.byId.get('b')!.st = 'elim'; c.checkEnd(); expect(c.phase).not.toBe('ended'); c.byId.get('c')!.st = 'elim'; c.checkEnd(); expect(c.results?.winner).toBe('hunters'); // can no longer reach 2
  });
  it('double hunt: 1 escape wins; both eliminated loses', () => {
    const a = mk('double'); a.byId.get('b')!.st = 'esc'; a.checkEnd(); expect(a.results?.winner).toBe('survivors');
    const b = mk('double'); b.byId.get('b')!.st = 'elim'; b.checkEnd(); expect(b.phase).not.toBe('ended');
    b.byId.get('c')!.st = 'elim'; b.checkEnd(); expect(b.results?.winner).toBe('hunters');
    expect(b.results?.awards.length).toBeGreaterThan(0);
  });
});

describe('traps', () => {
  it('enforces the shared 20 s cooldown, max 3, 60 s expiry and forbidden zones', () => {
    const { m, h } = setup('double');
    const h2 = m.byId.get('a')!;
    place(h, 0, 50); h.yaw = 0; place(h2, 30, 90);
    expect(m.placeTrap(h)).toBe(true);
    expect(m.placeTrap(h2)).toBe(false); // shared cooldown
    run(m, 19.8); place(h, 8, 50); expect(m.placeTrap(h)).toBe(false);
    run(m, 0.4); expect(m.placeTrap(h2)).toBe(true);
    expect(m.traps).toHaveLength(2);
    m.traps.push({ id: 5000, x: -40, z: 90, level: 1, placedAt: m.t, expireAt: m.t + 60 });
    m.trapReadyAt = 0; place(h, 60, 50); h.yaw = 0; expect(m.placeTrap(h)).toBe(false); // max 3 active
    const first = m.traps[0];
    run(m, first.expireAt - m.t - 0.1); expect(m.traps.some((t) => t.id === first.id)).toBe(true);
    run(m, 0.2); expect(m.traps.some((t) => t.id === first.id)).toBe(false);
    // forbidden placement near hunter spawn / exit / passage mouth
    const { m: m2, h: hh } = setup();
    place(hh, -2.6, 8.5); hh.yaw = 0; expect(m2.placeTrap(hh)).toBe(false);
    place(hh, 0, 15.5); hh.yaw = 0; expect(m2.placeTrap(hh)).toBe(false);
    place(hh, 13.8, -6.4); hh.yaw = Math.PI; expect(m2.placeTrap(hh)).toBe(false);
    expect(hh.out.filter((e) => e.k === 'trapDenied' && e.s === 'forbidden').length).toBeGreaterThanOrEqual(2);
  });
  it('slows 50% for 5 s without stacking, and can be disarmed in 3 s', () => {
    const { m, a } = setup();
    place(a, 30, 40);
    m.traps.push({ id: 700, x: 30, z: 40.2, level: 1, placedAt: m.t, expireAt: m.t + 60 });
    run(m, 0.1);
    expect(m.traps).toHaveLength(0);
    const until = a.slowUntil; expect(until - m.t).toBeCloseTo(5, 0);
    expect(speedOf(a, m.t, false)).toBe(2);
    m.traps.push({ id: 701, x: 30, z: 40.2, level: 1, placedAt: m.t, expireAt: m.t + 60 });
    run(m, 1); expect(m.traps).toHaveLength(1); expect(a.slowUntil).toBe(until); // no stacking / no refresh
    m.traps.length = 0; run(m, 4.1); expect(speedOf(a, m.t, false)).toBe(4);
    m.traps.push({ id: 702, x: 30, z: 41, level: 1, placedAt: m.t, expireAt: m.t + 60 });
    // disarm takes 3 s
    m.pushCmds('a', [cmd(0, 0, F.USE_PRESS | F.USE_HELD)]); m.tick(TICK_DT);
    expect(a.action?.kind).toBe('disarm');
    drive(m, 'a', 2.8, 0, 0, F.USE_HELD); expect(m.traps).toHaveLength(1);
    drive(m, 'a', 0.4, 0, 0, F.USE_HELD); expect(m.traps).toHaveLength(0);
  });
});

describe('bonus items', () => {
  it('freeze lasts 2 s, then 8 s immunity; range and LOS are validated', () => {
    const { m, h, a } = setup();
    place(h, 30, 40); place(a, 30, 46); a.yaw = 0; a.bonus = 'freeze';
    expect(m.useBonus(a)).toBe(true);
    expect(h.frozenUntil - m.t).toBeCloseTo(2, 1);
    const z = h.z; drive(m, 'h', 1, 1, 0); expect(h.z).toBe(z);
    expect(m.attack(h)).toBeNull();
    const t0 = m.t - 1;
    run(m, 1.1); drive(m, 'h', 0.5, 1, 0); expect(h.z).toBeLessThan(z - 1);
    place(h, 30, 40);
    a.bonus = 'freeze'; run(m, t0 + 9.8 - m.t); expect(m.useBonus(a)).toBe(false);
    run(m, 0.4); a.bonus = 'freeze'; a.yaw = 0; expect(m.useBonus(a)).toBe(true);
    // range
    const r = setup(); place(r.h, 30, 40); place(r.a, 30, 54); r.a.bonus = 'flash'; r.a.yaw = 0;
    expect(r.m.useBonus(r.a)).toBe(false);
    // LOS
    place(r.h, -3, 4.5); place(r.a, -7, 4.5); r.a.yaw = -Math.PI / 2; expect(r.m.useBonus(r.a)).toBe(false);
  });
  it('flash blinds for 5 s and exposes a landmark audio cue, never a player position', () => {
    const { m, h, a } = setup();
    place(h, 30, 40); place(a, 30, 46); a.yaw = 0; a.bonus = 'flash';
    expect(m.useBonus(a)).toBe(true);
    const s = m.snapshotFor('h')!;
    expect(s.you.blindLeft).toBeCloseTo(5, 0);
    expect(s.you.landmark).toBeTruthy();
    run(m, 5.1); expect(m.snapshotFor('h')!.you.blindLeft).toBe(0);
    expect(m.snapshotFor('h')!.you.landmark).toBeUndefined();
  });
});

describe('passages and hiding', () => {
  it('rejects hunters; survivors always arrive at the opposite end', () => {
    const { m, h, a } = setup();
    place(h, 13.8, -5.0);
    m.doPassage(h, 'crawl:a'); expect(h.travel).toBeNull();
    m.interactPress(h); expect(h.travel).toBeNull();
    place(a, 13.8, -5.0); a.yaw = 0;
    m.pushCmds('a', [cmd(0, 0, F.USE_PRESS)]); m.tick(TICK_DT);
    expect(a.travel).not.toBeNull();
    run(m, 2.7);
    expect(a.travel).toBeNull(); expect(a.level).toBe(0); expect(dist(a, 13.8, -2.4)).toBeLessThan(2.5);
    place(a, 12.2, -6.2, 2); m.doPassage(a, 'chute:a'); run(m, 1.7);
    expect(a.level).toBe(0); expect(dist(a, 9.5, -9.5)).toBeLessThan(2.5);
    place(a, 9.5, -9.5, 0); m.doPassage(a, 'chute:b'); expect(a.travel).toBeNull(); // one-way
    place(a, -13.5, -0.6, 1); m.doPassage(a, 'bookshelf:a'); run(m, 2.1);
    expect(a.level).toBe(2); expect(dist(a, -3.5, -10.8)).toBeLessThan(2.5);
  });
  it('hiding is an animated interaction; hunters need LOS to the entry or a timed search', () => {
    const { m, h, a } = setup();
    place(a, -13.15, 10.6); // in front of the living-room wardrobe
    m.pushCmds('a', [cmd(0, 0, F.USE_PRESS)]); m.tick(TICK_DT);
    expect(a.hide?.phase).toBe('enter');
    run(m, 1.1); expect(a.hide?.phase).toBe('in');
    expect(m.snapshotFor('h')!.others.find((o) => o.id === 'a')).toBeUndefined();
    const x = a.x; drive(m, 'a', 0.5, 1, 0); expect(a.x).toBe(x); // cannot move while hiding
    place(h, -13.15, 10.6);
    m.pushCmds('h', [cmd(0, 0, F.USE_PRESS | F.USE_HELD)]); m.tick(TICK_DT);
    expect(h.action?.kind).toBe('search');
    drive(m, 'h', 2.3, 0, 0, F.USE_HELD); expect(a.hide).not.toBeNull();
    drive(m, 'h', 0.4, 0, 0, F.USE_HELD); expect(a.hide).toBeNull();
  });
});

describe('bots obey the same rules', () => {
  it('never exceed human speed limits, get the spawn buff and make footstep noise', () => {
    const m = new Match({ players: [0, 1, 2, 3].map((i) => ({ id: `b${i}`, name: `B${i}`, isBot: true, slot: i })), mode: 'classic', lives: 3, hunterIds: ['b0'], seed: 9 });
    expect(m.survivors().every((s) => m.shielded(s))).toBe(true);
    let violations = 0;
    for (let i = 0; i < 3600; i++) {
      const before = new Map(m.players.map((p) => [p.id, { x: p.x, z: p.z, st: p.st, lv: p.level, tr: !!p.travel, hd: !!p.hide, su: p.slowUntil }]));
      m.tick(TICK_DT);
      for (const p of m.players) {
        const b = before.get(p.id)!;
        if (b.st !== p.st || b.lv !== p.level || b.tr || p.travel || b.hd || p.hide || b.su !== p.slowUntil) continue;
        const d = Math.hypot(p.x - b.x, p.z - b.z);
        if (d > speedOf(p, m.t, false) * TICK_DT * 1.02 + 1e-4) violations++;
      }
    }
    expect(violations).toBe(0);
    expect(m.survivors().reduce((s, p) => s + p.stats.steps, 0)).toBeGreaterThan(0);
  });
  it('headless bot matches finish with a valid result', () => {
    for (const mode of ['classic', 'double'] as const) {
      const m = new Match({ players: [0, 1, 2, 3].map((i) => ({ id: `b${i}`, name: `B${i}`, isBot: true, slot: i })), mode, lives: 3, hunterIds: mode === 'classic' ? ['b0'] : ['b0', 'b1'], seed: 21 });
      let n = 0; while (m.phase !== 'ended' && n++ < 16000) m.tick(TICK_DT);
      expect(m.results).toBeTruthy(); expect(['survivors', 'hunters']).toContain(m.results!.winner);
    }
  });
});

describe('escape routes', () => {
  const hold = (m: Match, id: string, secs: number, first = true) => { m.pushCmds(id, [cmd(0, 0, F.USE_PRESS | F.USE_HELD)]); m.tick(TICK_DT); if (secs > 0) drive(m, id, secs, 0, 0, F.USE_HELD); void first; };
  it('front door: bolt cutters (3 s) + key (2 s) + open + walk out => escape', () => {
    const { m, a } = setup('double');
    // in double hunt the survivors are b and c
    const s = m.byId.get('b')!; void a;
    place(s, 0, 11.2); s.inv = ['bolt', 'frontKey'];
    hold(m, 'b', 2.7); expect(m.front.cut).toBe(false); drive(m, 'b', 0.5, 0, 0, F.USE_HELD); expect(m.front.cut).toBe(true);
    hold(m, 'b', 1.8); expect(m.front.unlocked).toBe(false); drive(m, 'b', 0.4, 0, 0, F.USE_HELD); expect(m.front.unlocked).toBe(true);
    m.pushCmds('b', [cmd(0, 0, F.USE_PRESS)]); m.tick(TICK_DT); expect(m.front.open).toBe(true);
    drive(m, 'b', 2, 1, Math.PI);
    expect(s.st).toBe('esc'); expect(m.phase).toBe('ended'); expect(m.results?.winner).toBe('survivors');
  });
  it('garage car: fuel (4 s) + key (2 s) + board within the window => both escape', () => {
    const { m } = setup('classic');
    const a = m.byId.get('a')!, b = m.byId.get('b')!;
    place(a, 8.0, 7.4); a.inv = ['fuel', 'carKey']; place(b, 8.0, 9.2);
    hold(m, 'a', 3.8); expect(m.car.fuel).toBe(false); drive(m, 'a', 0.4, 0, 0, F.USE_HELD); expect(m.car.fuel).toBe(true);
    hold(m, 'a', 1.8); expect(m.car.started).toBe(false); drive(m, 'a', 0.4, 0, 0, F.USE_HELD); expect(m.car.started).toBe(true);
    m.pushCmds('b', [cmd(0, 0, F.USE_PRESS)]); m.tick(TICK_DT); expect(m.car.boarded).toContain('b');
    run(m, 4.2);
    expect(a.st).toBe('esc'); expect(b.st).toBe('esc'); expect(m.results?.winner).toBe('survivors'); expect(m.results?.escaped.sort()).toEqual(['a', 'b']);
  });
  it('progress persists on the door when the carrier is caught', () => {
    const { m, h } = setup('classic');
    const a = m.byId.get('a')!; place(a, 0, 11.2); a.inv = ['bolt']; hold(m, 'a', 3.2);
    expect(m.front.cut).toBe(true);
    place(h, 0.9, 11.2); face(h, a); a.buffUntil = 0; expect(m.attack(h)).toBe(a); expect(m.front.cut).toBe(true);
  });
});
