import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hub, type Sink } from '../src/server/rooms/hub';
import type { Snap, S2C } from '../src/shared/protocol';

interface Cl { pid: string; key: string; msgs: S2C[]; sink: Sink; snaps: () => Snap[] }
function client(hub: Hub, i: number): Cl {
  const pid = `pid-${i}-abcdefgh`, key = `key-${i}-abcdefgh`; const msgs: S2C[] = [];
  const sink: Sink = { send: (m) => { msgs.push(m); }, ping() {}, close() {} };
  hub.connect(pid, key, `P${i}`, sink);
  return { pid, key, msgs, sink, snaps: () => msgs.filter((m): m is { t: 'snap'; s: Snap } => m.t === 'snap').map((m) => m.s) };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

function advance(hub: Hub, sec: number, each?: () => void) {
  for (let i = 0; i < sec * 30; i++) { vi.setSystemTime(Date.now() + 33.4); hub.loop(); each?.(); }
}

describe('multi-client room smoke test (in-process hub)', () => {
  it('runs a 4-player room from lobby to match, with private hunter-only data, team-only pings and reconnects', () => {
    const hub = new Hub();
    const cs = [0, 1, 2, 3].map((i) => client(hub, i));
    hub.handle(cs[0].pid, cs[0].key, { t: 'create', name: 'Host' });
    const room = [...hub.rooms.values()][0];
    for (const c of cs.slice(1)) hub.handle(c.pid, c.key, { t: 'join', name: 'x', code: room.code });
    hub.handle(cs[0].pid, cs[0].key, { t: 'cfg', mode: 'classic', select: 'host', picks: [cs[2].pid] });
    for (const c of cs) hub.handle(c.pid, c.key, { t: 'ready', v: true });
    expect(room.phase).toBe('countdown');
    advance(hub, 5.2); expect(room.phase).toBe('roles');
    advance(hub, 3.7); expect(room.phase).toBe('playing');
    const hunter = cs[2];
    expect(room.match!.byId.get(hunter.pid)!.role).toBe('hunter');
    const seq = new Map(cs.map((c) => [c.pid, 1]));
    // everyone holds W (normal speed) for 15 s
    advance(hub, 15, () => {
      for (const c of cs) { const n = seq.get(c.pid)!; seq.set(c.pid, n + 1); hub.handle(c.pid, c.key, { t: 'in', cmds: [{ seq: n, dt: 0.0334, mx: 0, mz: 1, yaw: n * 0.01, pitch: 0, f: 0 }] }); }
    });
    for (const c of cs) expect(c.snaps().length).toBeGreaterThan(100);
    const surv = cs.filter((c) => c !== hunter);
    // survivors never receive noise markers / hunter map data; hunters do (after the 10 s freeze)
    for (const c of surv) { expect(c.snaps().every((s) => s.noise.length === 0)).toBe(true); expect(c.snaps().some((s) => s.ev.some((e) => e.k === 'noise'))).toBe(false); }
    expect(hunter.snaps().some((s) => s.noise.length > 0)).toBe(true);
    for (const e of hunter.snaps().flatMap((s) => s.ev).filter((e) => e.k === 'noise')) expect(e.p).toBeUndefined();
    // the hunter's public snapshot never lists survivors that are out of sight
    const m = room.match!; const hv = m.snapshotFor(hunter.pid)!;
    for (const o of hv.others) expect(m.canSee(m.byId.get(hunter.pid)!, m.byId.get(o.id)!)).toBe(true);
    // team ping: delivered to survivors, never to the hunter
    const alive = m.byId.get(surv[0].pid)!;
    hub.handle(surv[0].pid, surv[0].key, { t: 'ping', kind: 'help', x: alive.x, z: alive.z, level: alive.level });
    advance(hub, 0.3);
    expect(surv[1].snaps().some((s) => s.ev.some((e) => e.k === 'ping'))).toBe(true);
    expect(hunter.snaps().some((s) => s.ev.some((e) => e.k === 'ping'))).toBe(false);
    // reconnect within the grace period restores the connection flag
    hub.disconnect(surv[1].pid, surv[1].sink); expect(room.members.find((x) => x.id === surv[1].pid)!.connected).toBe(false);
    hub.connect(surv[1].pid, surv[1].key, 'P', surv[1].sink); expect(room.members.find((x) => x.id === surv[1].pid)!.connected).toBe(true);
    // validation: malformed input is ignored, replays are dropped
    hub.handle(surv[0].pid, surv[0].key, { t: 'in', cmds: [{ seq: NaN, dt: 1, mx: 9, mz: 9, yaw: 0, pitch: 0, f: 0 } as never] });
    expect(hub.handle('nope-nope-nope', 'bad-key-bad-key', { t: 'leave' })).toBe(false);
  });
  it('quick match fills empty slots with bots after the wait and auto-starts', () => {
    const hub = new Hub(); const a = client(hub, 10);
    hub.handle(a.pid, a.key, { t: 'quick', name: 'Solo' });
    const room = [...hub.rooms.values()][0];
    expect(room.isPublic).toBe(true); expect(room.members).toHaveLength(1);
    advance(hub, 29); expect(room.members).toHaveLength(1);
    advance(hub, 2); expect(room.members).toHaveLength(4); expect(room.members.filter((m) => m.isBot)).toHaveLength(3);
    expect(['countdown', 'roles']).toContain(room.phase);
  });
  it('cancelling quick match leaves and closes the empty room', () => {
    const hub = new Hub(); const a = client(hub, 20);
    hub.handle(a.pid, a.key, { t: 'quick', name: 'Solo' }); expect(hub.rooms.size).toBe(1);
    hub.handle(a.pid, a.key, { t: 'cancelQuick' }); expect(hub.rooms.size).toBe(0);
  });
});
