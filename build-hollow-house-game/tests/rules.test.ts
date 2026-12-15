import { describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LEN } from '../src/shared/constants';
import { makeRng } from '../src/shared/rng';
import { generateRoomCode, normalizeCode, selectHunters } from '../src/server/rooms/rules';
import { Hub, type Sink } from '../src/server/rooms/hub';
import type { S2C } from '../src/shared/protocol';

const members = ['p1', 'p2', 'p3', 'p4'].map((id) => ({ id, isBot: id === 'p4' }));

describe('room codes', () => {
  it('are 5 chars, unambiguous and unique', () => {
    const seen = new Set<string>();
    const rng = makeRng(5);
    for (let i = 0; i < 3000; i++) {
      const c = generateRoomCode(seen, rng);
      expect(c).toHaveLength(ROOM_CODE_LEN);
      for (const ch of c) expect(ROOM_CODE_ALPHABET.includes(ch)).toBe(true);
      expect(/[01OI]/.test(c)).toBe(false);
      expect(seen.has(c)).toBe(false);
      seen.add(c);
    }
    expect(normalizeCode('ab c-d2e')).toBe('ABCD2');
  });
});

describe('hunter selection', () => {
  it('returns the right count per mode', () => {
    for (const method of ['random', 'volunteer', 'host'] as const) {
      expect(selectHunters({ members, mode: 'classic', method, volunteers: [], picks: [], prev: [], isPublic: false, rng: makeRng(1) })).toHaveLength(1);
      const d = selectHunters({ members, mode: 'double', method, volunteers: [], picks: [], prev: [], isPublic: false, rng: makeRng(1) });
      expect(d).toHaveLength(2);
      expect(new Set(d).size).toBe(2);
    }
  });
  it('random avoids repeating the previous hunter', () => {
    for (let s = 0; s < 200; s++) {
      const h = selectHunters({ members, mode: 'classic', method: 'random', volunteers: [], picks: [], prev: ['p1'], isPublic: true, rng: makeRng(s) });
      expect(h[0]).not.toBe('p1');
    }
    // double hunt with 2 previous hunters: they should not return while 2 fresh players exist
    for (let s = 0; s < 100; s++) {
      const h = selectHunters({ members, mode: 'double', method: 'random', volunteers: [], picks: [], prev: ['p1', 'p2'], isPublic: true, rng: makeRng(s) });
      expect(h.sort()).toEqual(['p3', 'p4']);
    }
  });
  it('volunteers are chosen first and gaps are filled randomly; bots cannot volunteer', () => {
    const v = selectHunters({ members, mode: 'classic', method: 'volunteer', volunteers: ['p2'], picks: [], prev: [], isPublic: true, rng: makeRng(3) });
    expect(v).toEqual(['p2']);
    const d = selectHunters({ members, mode: 'double', method: 'volunteer', volunteers: ['p3'], picks: [], prev: [], isPublic: true, rng: makeRng(3) });
    expect(d).toContain('p3'); expect(d).toHaveLength(2);
    const b = selectHunters({ members, mode: 'classic', method: 'volunteer', volunteers: ['p4'], picks: [], prev: [], isPublic: true, rng: makeRng(3) });
    expect(b).not.toEqual(['p4']);
  });
  it('host choice works (bots allowed) in private rooms only', () => {
    expect(selectHunters({ members, mode: 'classic', method: 'host', volunteers: [], picks: ['p4'], prev: [], isPublic: false, rng: makeRng(1) })).toEqual(['p4']);
    expect(selectHunters({ members, mode: 'double', method: 'host', volunteers: [], picks: ['p2', 'p3'], prev: [], isPublic: false, rng: makeRng(1) }).sort()).toEqual(['p2', 'p3']);
    const pub = selectHunters({ members, mode: 'classic', method: 'host', volunteers: [], picks: ['p4'], prev: ['p4'], isPublic: true, rng: makeRng(1) });
    expect(pub).not.toEqual(['p4']);
  });
});

function fakeSink() { const msgs: S2C[] = []; const s: Sink = { send: (m) => { msgs.push(m); }, ping: () => {}, close: () => {} }; return { s, msgs }; }

describe('hub: capacity and join rules', () => {
  it('caps rooms at 4 and refuses joins once started', () => {
    const hub = new Hub();
    const sinks = [0, 1, 2, 3, 4, 5].map((i) => { const f = fakeSink(); hub.connect(`pid-${i}-aaaaaa`, `key-${i}-aaaaaa`, `P${i}`, f.s); return f; });
    const pid = (i: number) => ({ pid: `pid-${i}-aaaaaa`, key: `key-${i}-aaaaaa` });
    hub.handle(pid(0).pid, pid(0).key, { t: 'create', name: 'Host' });
    const room = [...hub.rooms.values()][0];
    expect(room.members).toHaveLength(1);
    for (const i of [1, 2, 3]) hub.handle(pid(i).pid, pid(i).key, { t: 'join', name: 'x', code: room.code.toLowerCase() });
    expect(room.members).toHaveLength(4);
    hub.handle(pid(4).pid, pid(4).key, { t: 'join', name: 'x', code: room.code });
    expect(sinks[4].msgs.some((m) => m.t === 'err' && m.code === 'roomFull')).toBe(true);
    hub.handle(pid(5).pid, pid(5).key, { t: 'join', name: 'x', code: 'ZZZZZ' });
    expect(sinks[5].msgs.some((m) => m.t === 'err' && m.code === 'notFound')).toBe(true);
    room.phase = 'playing';
    room.members.pop();
    hub.handle(pid(4).pid, pid(4).key, { t: 'join', name: 'x', code: room.code });
    expect(sinks[4].msgs.some((m) => m.t === 'err' && m.code === 'started')).toBe(true);
  });
  it('solo practice creates 1 human + 3 bots; bots are never host', () => {
    const hub = new Hub();
    const f = fakeSink(); hub.connect('solo-pid-aaaa', 'solo-key-aaaa', 'Solo', f.s);
    hub.handle('solo-pid-aaaa', 'solo-key-aaaa', { t: 'create', name: 'Solo', solo: true });
    const room = [...hub.rooms.values()][0];
    expect(room.members.filter((m) => m.isBot)).toHaveLength(3);
    expect(room.hostId).toBe('solo-pid-aaaa');
  });
});
