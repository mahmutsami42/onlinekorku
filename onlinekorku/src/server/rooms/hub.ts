// Room manager, sessions and the 30 Hz game loop. Transport-agnostic: the HTTP/SSE routes plug in via Sink.
import {
  MAX_PLAYERS, QUICK_FILL_S, RECONNECT_GRACE_S, SLOT_COLORS, START_COUNTDOWN_S, TICK_DT, NAME_MAX, PING_KINDS,
  type GameMode, type HunterSelect, type PingKind,
} from '../../shared/constants';
import type { C2S, Cmd, RoomView, S2C, SlotView } from '../../shared/protocol';
import { makeRng, randomSeed } from '../../shared/rng';
import { Match } from '../game/match';
import { generateRoomCode, normalizeCode, selectHunters } from './rules';

export interface Sink { send(msg: S2C): void; ping(): void; close(): void }
interface Member { id: string; name: string; isBot: boolean; ready: boolean; volunteer: boolean; slot: number; connected: boolean; dcAt: number }
interface Session { pid: string; key: string; name: string; room: string | null; sink: Sink | null; lastSeen: number; msgCount: number; msgWindow: number; inCount: number }

const BOT_NAMES = ['Bot Mert', 'Bot Elif', 'Bot Can', 'Bot Deniz', 'Bot Selin', 'Bot Arda'];

export class Room {
  code: string; hostId = ''; mode: GameMode = 'classic'; select: HunterSelect = 'random'; lives = 3;
  isPublic: boolean; members: Member[] = []; picks: string[] = [];
  phase: RoomView['phase'] = 'lobby'; countdownEnd = 0; rolesEnd = 0; quickDeadline = 0; lastHunters: string[] = [];
  match: Match | null = null; acc = 0; tickN = 0; roleMap = new Map<string, { role: 'survivor' | 'hunter'; hk?: 'warden' | 'raven' }>();
  emptySince = 0; resultsAt = 0;
  constructor(code: string, isPublic: boolean) { this.code = code; this.isPublic = isPublic; }
  humans() { return this.members.filter((m) => !m.isBot); }
  freeSlot() { for (let i = 0; i < MAX_PLAYERS; i++) if (!this.members.some((m) => m.slot === i)) return i; return -1; }
}

export class Hub {
  sessions = new Map<string, Session>();
  rooms = new Map<string, Room>();
  timer: ReturnType<typeof setInterval> | null = null;
  last = Date.now();
  rng = makeRng(randomSeed());
  now = () => Date.now() / 1000;

  start() {
    if (this.timer) return;
    this.last = Date.now();
    this.timer = setInterval(() => this.loop(), 1000 / 30);
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  // ------------------------------------------------------------ sessions
  connect(pid: string, key: string, name: string, sink: Sink): boolean {
    this.start();
    let s = this.sessions.get(pid);
    if (s && s.key !== key) return false;
    if (!s) { s = { pid, key, name: this.cleanName(name), room: null, sink: null, lastSeen: Date.now(), msgCount: 0, msgWindow: 0, inCount: 0 }; this.sessions.set(pid, s); }
    s.sink?.close();
    s.sink = sink; s.lastSeen = Date.now();
    sink.send({ t: 'hello', pid });
    const room = s.room ? this.rooms.get(s.room) : undefined;
    if (room) {
      const m = room.members.find((x) => x.id === pid);
      if (m) { m.connected = true; room.match?.setConnected(pid, true); }
      else s.room = null;
    }
    this.sendRoom(s);
    return true;
  }
  disconnect(pid: string, sink: Sink) {
    const s = this.sessions.get(pid);
    if (!s || s.sink !== sink) return;
    s.sink = null; s.lastSeen = Date.now();
    const room = s.room ? this.rooms.get(s.room) : undefined;
    const m = room?.members.find((x) => x.id === pid);
    if (room && m) { m.connected = false; m.dcAt = this.now(); room.match?.setConnected(pid, false); this.broadcastRoom(room); }
  }
  private cleanName(n: unknown): string {
    const s = typeof n === 'string' ? n.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX) : '';
    return s || 'Oyuncu';
  }
  private err(s: Session, code: string) { s.sink?.send({ t: 'err', code }); }

  // ------------------------------------------------------------ message handling
  handle(pid: string, key: string, msg: C2S): boolean {
    const s = this.sessions.get(pid);
    if (!s || s.key !== key || !msg || typeof msg !== 'object') return false;
    const nowMs = Date.now();
    if (nowMs - s.msgWindow > 1000) { s.msgWindow = nowMs; s.msgCount = 0; s.inCount = 0; }
    if (msg.t === 'in') { s.inCount++; if (s.inCount > 60) return true; } else { s.msgCount++; if (s.msgCount > 40) { this.err(s, 'rate'); return true; } }
    s.lastSeen = nowMs;
    const room = s.room ? this.rooms.get(s.room) : undefined;
    switch (msg.t) {
      case 'create': this.create(s, msg.name, !!msg.solo); break;
      case 'join': this.join(s, msg.name, normalizeCode(msg.code)); break;
      case 'quick': this.quick(s, msg.name); break;
      case 'cancelQuick': case 'leave': this.leave(s); break;
      case 'in': if (room?.match && room.phase === 'playing' && Array.isArray(msg.cmds)) room.match.pushCmds(pid, msg.cmds as Cmd[]); break;
      case 'drop': if (room?.match && room.phase === 'playing') room.match.handleDrop(pid, Number(msg.slot), Number(msg.n)); break;
      case 'ping':
        if (room?.match && room.phase === 'playing' && PING_KINDS.includes(msg.kind as PingKind)) room.match.handlePing(pid, msg.kind, Number(msg.x), Number(msg.z), Number(msg.level));
        break;
      default: if (room) this.lobbyMsg(s, room, msg);
    }
    return true;
  }

  private newMember(s: Session, room: Room): Member {
    return { id: s.pid, name: s.name, isBot: false, ready: false, volunteer: false, slot: room.freeSlot(), connected: true, dcAt: 0 };
  }
  private create(s: Session, name: string, solo: boolean) {
    if (s.room) this.leave(s);
    s.name = this.cleanName(name);
    const room = new Room(generateRoomCode(this.rooms, this.rng), false);
    this.rooms.set(room.code, room);
    room.hostId = s.pid;
    room.members.push(this.newMember(s, room));
    s.room = room.code;
    if (solo) { while (room.members.length < MAX_PLAYERS) this.addBot(room); }
    this.broadcastRoom(room);
  }
  private join(s: Session, name: string, code: string) {
    if (code.length < 5) return this.err(s, 'badCode');
    const room = this.rooms.get(code);
    if (!room) return this.err(s, 'notFound');
    const existing = room.members.find((m) => m.id === s.pid);
    if (existing) { s.room = room.code; existing.connected = true; return this.broadcastRoom(room); }
    if (room.phase !== 'lobby' && room.phase !== 'countdown') return this.err(s, 'started');
    if (room.members.length >= MAX_PLAYERS) return this.err(s, 'roomFull');
    if (s.room) this.leave(s);
    s.name = this.cleanName(name);
    room.members.push(this.newMember(s, room));
    s.room = room.code;
    this.afterRosterChange(room);
  }
  private quick(s: Session, name: string) {
    if (s.room) this.leave(s);
    s.name = this.cleanName(name);
    let room = [...this.rooms.values()].find((r) => r.isPublic && r.phase === 'lobby' && r.members.length < MAX_PLAYERS && r.quickDeadline > 0);
    if (!room) {
      room = new Room(generateRoomCode(this.rooms, this.rng), true);
      room.quickDeadline = this.now() + QUICK_FILL_S;
      this.rooms.set(room.code, room);
      room.hostId = s.pid;
    }
    room.members.push(this.newMember(s, room));
    s.room = room.code;
    this.afterRosterChange(room);
  }
  private afterRosterChange(room: Room) {
    if (room.members.length >= MAX_PLAYERS && room.quickDeadline > 0 && room.humans().length === MAX_PLAYERS) room.quickDeadline = 0;
    this.checkCountdown(room);
    this.broadcastRoom(room);
  }
  private addBot(room: Room): boolean {
    if (room.members.length >= MAX_PLAYERS) return false;
    const used = new Set(room.members.map((m) => m.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${room.members.length}`;
    room.members.push({ id: `bot-${Math.floor(this.rng() * 1e9).toString(36)}`, name, isBot: true, ready: true, volunteer: false, slot: room.freeSlot(), connected: true, dcAt: 0 });
    return true;
  }
  private leave(s: Session) {
    const room = s.room ? this.rooms.get(s.room) : undefined;
    s.room = null;
    if (!room) return this.sendRoom(s);
    const i = room.members.findIndex((m) => m.id === s.pid);
    if (i >= 0) {
      if (room.phase === 'playing' && room.match) {
        const p = room.match.byId.get(s.pid);
        if (p) { p.connected = false; p.dcAt = room.match.t - RECONNECT_GRACE_S - 1; }
        room.members[i].connected = false; room.members[i].dcAt = -1e9;
        room.members[i].name = room.members[i].name; // kept for the roster until the room closes
        room.members[i].isBot = false;
        (room.members[i] as Member & { gone?: boolean }).gone = true;
      } else {
        room.members.splice(i, 1);
        room.picks = room.picks.filter((p) => p !== s.pid);
      }
    }
    this.afterLeave(room, s.pid);
    this.sendRoom(s);
  }
  private afterLeave(room: Room, leaverId: string) {
    const humans = room.members.filter((m) => !m.isBot && !(m as Member & { gone?: boolean }).gone);
    if (humans.length === 0) { this.rooms.delete(room.code); return; }
    if (room.hostId === leaverId || !room.members.some((m) => m.id === room.hostId && !m.isBot)) room.hostId = humans[0].id;
    if (room.phase !== 'playing' && room.phase !== 'results' && room.phase !== 'roles') this.checkCountdown(room);
    this.broadcastRoom(room);
  }

  private lobbyMsg(s: Session, room: Room, msg: C2S) {
    const me = room.members.find((m) => m.id === s.pid);
    if (!me) return;
    const isHost = room.hostId === s.pid;
    const inLobby = room.phase === 'lobby' || room.phase === 'countdown';
    switch (msg.t) {
      case 'ready': if (inLobby) { me.ready = !!msg.v; this.checkCountdown(room); } break;
      case 'volunteer': if (inLobby) me.volunteer = !!msg.v; break;
      case 'cfg':
        if (!isHost || !inLobby) return this.err(s, 'notHost');
        if (msg.mode === 'classic' || msg.mode === 'double') room.mode = msg.mode;
        if (msg.select === 'random' || msg.select === 'volunteer' || msg.select === 'host') room.select = msg.select === 'host' && room.isPublic ? 'random' : msg.select;
        if (typeof msg.lives === 'number') room.lives = Math.max(1, Math.min(5, Math.floor(msg.lives)));
        if (Array.isArray(msg.picks)) room.picks = msg.picks.filter((p) => typeof p === 'string' && room.members.some((m) => m.id === p)).slice(0, 2);
        for (const m of room.humans()) if (m.id !== room.hostId) m.ready = false;
        this.checkCountdown(room);
        break;
      case 'addBot': if (!isHost || !inLobby) return this.err(s, 'notHost'); if (room.isPublic) return; this.addBot(room); this.checkCountdown(room); break;
      case 'removeBot': case 'kick': {
        if (!isHost || !inLobby) return this.err(s, 'notHost');
        const i = room.members.findIndex((m) => m.id === msg.id && m.id !== s.pid);
        if (i < 0) break;
        const [rm] = room.members.splice(i, 1);
        room.picks = room.picks.filter((p) => p !== rm.id);
        if (!rm.isBot) { const ks = this.sessions.get(rm.id); if (ks) { ks.room = null; ks.sink?.send({ t: 'kicked' }); this.sendRoom(ks); } }
        this.checkCountdown(room);
        break;
      }
      case 'rematch':
        if (room.phase === 'results') {
          room.phase = 'lobby'; room.match = null; room.roleMap.clear();
          for (const m of room.members) { m.ready = m.isBot; m.volunteer = false; }
          room.members = room.members.filter((m) => m.isBot || !(m as Member & { gone?: boolean }).gone);
          for (const m of room.humans()) this.sessions.get(m.id)?.sink?.send({ t: 'rematch' });
        }
        break;
      default: break;
    }
    this.broadcastRoom(room);
  }

  private checkCountdown(room: Room) {
    const full = room.members.length === MAX_PLAYERS && room.members.every((m) => m.ready && m.connected);
    if (room.phase === 'lobby' && full) { room.phase = 'countdown'; room.countdownEnd = this.now() + START_COUNTDOWN_S; }
    else if (room.phase === 'countdown' && !full) room.phase = 'lobby';
  }

  // ------------------------------------------------------------ views
  roomView(room: Room, pid: string): RoomView {
    const t = this.now();
    const slots: (SlotView | null)[] = [null, null, null, null];
    for (const m of room.members) {
      const r = room.roleMap.get(m.id);
      slots[m.slot] = { id: m.id, name: m.name, bot: m.isBot, ready: m.ready, volunteer: m.volunteer, host: m.id === room.hostId, connected: m.connected, role: r?.role, hk: r?.hk, color: SLOT_COLORS[m.slot] };
    }
    return {
      code: room.code, mode: room.mode, select: room.select, lives: room.lives, hostId: room.hostId, phase: room.phase, isPublic: room.isPublic,
      countdown: room.phase === 'countdown' ? Math.max(0, room.countdownEnd - t) : room.phase === 'roles' ? Math.max(0, room.rolesEnd - t) : 0,
      quickLeft: room.quickDeadline > 0 ? Math.max(0, room.quickDeadline - t) : 0, slots, picks: room.picks, you: pid,
    };
  }
  private sendRoom(s: Session) {
    const room = s.room ? this.rooms.get(s.room) : undefined;
    s.sink?.send({ t: 'room', room: room ? this.roomView(room, s.pid) : null });
  }
  broadcastRoom(room: Room) {
    for (const m of room.members) { if (m.isBot) continue; const s = this.sessions.get(m.id); if (s) this.sendRoom(s); }
  }

  // ------------------------------------------------------------ loop
  private startRoles(room: Room) {
    const rng = makeRng(randomSeed());
    const hunters = selectHunters({
      members: room.members, mode: room.mode, method: room.select, volunteers: room.members.filter((m) => m.volunteer).map((m) => m.id),
      picks: room.picks, prev: room.lastHunters, isPublic: room.isPublic, rng,
    });
    room.roleMap.clear();
    hunters.forEach((h, i) => room.roleMap.set(h, { role: 'hunter', hk: i === 0 ? 'warden' : 'raven' }));
    for (const m of room.members) if (!room.roleMap.has(m.id)) room.roleMap.set(m.id, { role: 'survivor' });
    room.lastHunters = hunters;
    room.phase = 'roles'; room.rolesEnd = this.now() + 3.5;
    this.broadcastRoom(room);
  }
  private startMatch(room: Room) {
    const hunterIds = [...room.roleMap.entries()].filter(([, v]) => v.role === 'hunter').map(([k]) => k);
    room.match = new Match({
      players: room.members.map((m) => ({ id: m.id, name: m.name, isBot: m.isBot, slot: m.slot })),
      mode: room.mode, lives: room.lives, hunterIds, seed: randomSeed(),
    });
    for (const m of room.members) if (!m.isBot && !m.connected) room.match.setConnected(m.id, false);
    room.phase = 'playing'; room.acc = 0; room.tickN = 0;
    this.broadcastRoom(room);
  }

  loop() {
    const nowMs = Date.now();
    const dtReal = Math.min(0.25, (nowMs - this.last) / 1000);
    this.last = nowMs;
    const t = this.now();
    for (const room of [...this.rooms.values()]) {
      try { this.tickRoom(room, dtReal, t); } catch (e) { console.error('room tick failed', room.code, e); }
    }
    // housekeeping
    for (const [pid, s] of this.sessions) {
      if (!s.sink && nowMs - s.lastSeen > 120000 && !s.room) this.sessions.delete(pid);
      else if (s.sink && nowMs - s.lastSeen > 15000 && this.tickKeep(s)) { /* keepalive sent */ }
    }
  }
  private tickKeep(s: Session) { s.sink?.ping(); s.lastSeen = Date.now(); return true; }

  private tickRoom(room: Room, dtReal: number, t: number) {
    // drop members that stayed disconnected beyond the grace period while in the lobby
    if (room.phase === 'lobby' || room.phase === 'countdown') {
      const stale = room.members.filter((m) => !m.isBot && !m.connected && t - m.dcAt > RECONNECT_GRACE_S);
      for (const m of stale) {
        room.members.splice(room.members.indexOf(m), 1);
        const ss = this.sessions.get(m.id); if (ss && ss.room === room.code) ss.room = null;
        this.afterLeave(room, m.id);
      }
      if (!this.rooms.has(room.code)) return;
    }
    if (room.phase === 'lobby' && room.quickDeadline > 0 && t >= room.quickDeadline) {
      while (room.members.length < MAX_PLAYERS) this.addBot(room);
      room.quickDeadline = 0;
      for (const m of room.members) m.ready = true;
      this.checkCountdown(room);
      this.broadcastRoom(room);
    }
    if (room.phase === 'lobby' && room.quickDeadline > 0 && Math.floor(t * 2) !== Math.floor((t - dtReal) * 2) && room.tickN++ % 1 === 0) this.broadcastRoom(room);
    if (room.phase === 'countdown') {
      if (t >= room.countdownEnd) this.startRoles(room);
      else if (Math.floor(t * 4) !== Math.floor((t - dtReal) * 4)) this.broadcastRoom(room);
    } else if (room.phase === 'roles') {
      if (t >= room.rolesEnd) this.startMatch(room);
    } else if (room.phase === 'playing' && room.match) {
      const m = room.match;
      room.acc += dtReal;
      let n = 0;
      while (room.acc >= TICK_DT && n < 5) {
        m.tick(TICK_DT); room.acc -= TICK_DT; room.tickN++; n++;
        if (room.tickN % 2 === 0) this.sendSnaps(room);
      }
      if (m.phase === 'ended') { this.sendSnaps(room); room.phase = 'results'; room.resultsAt = t; this.broadcastRoom(room); }
    } else if (room.phase === 'results' && room.match) {
      if (Math.floor(t * 2) !== Math.floor((t - dtReal) * 2)) this.sendSnaps(room);
    }
    // close dead rooms
    const connected = room.members.some((m) => !m.isBot && m.connected && !(m as Member & { gone?: boolean }).gone);
    if (!connected) { if (!room.emptySince) room.emptySince = t; else if (t - room.emptySince > 90) this.rooms.delete(room.code); } else room.emptySince = 0;
  }

  private sendSnaps(room: Room) {
    const m = room.match; if (!m) return;
    for (const mem of room.members) {
      if (mem.isBot || !mem.connected) continue;
      const s = this.sessions.get(mem.id);
      if (!s?.sink) continue;
      const snap = m.snapshotFor(mem.id);
      if (snap) s.sink.send({ t: 'snap', s: snap });
    }
  }
}

const g = globalThis as typeof globalThis & { __hollowHub?: Hub };
export function getHub(): Hub {
  if (!g.__hollowHub) g.__hollowHub = new Hub();
  g.__hollowHub.start();
  return g.__hollowHub;
}
