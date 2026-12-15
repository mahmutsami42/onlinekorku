// Authoritative match simulation. Pure TypeScript, driven by tick(dt) — deterministic given a seed,
// so it can be unit-tested and run headless (npm run simulate).
import {
  ATTACK_CD, ATTACK_RANGE, BONUS_AIM_DOT, BONUS_RANGE, BUFF_S, BUFF_SPEED_MULT, CAR_BOARD_RANGE, CAR_START_S, CAR_WINDOW_S, CUT_CHAIN_S, DISARM_S,
  EFFECT_IMMUNITY_S, FLASH_S_EFFECT, FREEZE_S, FREEZE_S_EFFECT, FUEL_S, HEAR_RANGE, HIDE_ANIM_S, HISTORY_S, HUNTER_EYE, HUNTER_RADIUS, HUNTER_SEARCH_S,
  HUNTER_SPEED, INTERACT_RANGE, LAG_COMP_MAX_MS, MATCH_S, NEAR_MISS_R, NOISE_FADE_S, PING_COOLDOWN_S, RESPAWN_S, SLOT_COLORS, SLOW_MULT, SLOW_S,
  STEALTH_MULT, STEP_NOISE_DIST, SURVIVOR_EYE, SURVIVOR_RADIUS, SURVIVOR_SPEED, TRAP_COOLDOWN_S, TRAP_LIFE_S, TRAP_MAX, TRAP_TRIGGER_R,
  UNLOCK_S, VIEW_RANGE, escapeNeeded, type BonusKind, type GameMode, type HunterKind, type ItemKind, type PingKind, PING_KINDS,
} from '../../shared/constants';
import { circleFree, hasLOS, moveBody, resolveLevelY } from '../../shared/collision';
import { CAR_POS, FRONT_DOOR_POS, GLASS_PATCHES, HIDE_RADIUS, HUNTER_SPAWNS, type HideSpot, type Passage } from '../../shared/map';
import { F, type Award, type Cmd, type Ev, type NoiseView, type PlayerStat, type PlayerView, type Results, type RosterEntry, type SelfView, type Snap } from '../../shared/protocol';
import { makeRng, type Rng } from '../../shared/rng';
import { nearestNode } from '../../shared/nav';
import { dropSpot, getWorld, pickSpawns, rollItems, trapForbidden, type World } from '../../shared/world';
import { BotBrain } from './bots';

export interface InitPlayer { id: string; name: string; isBot: boolean; slot: number }
export interface MatchOpts { players: InitPlayer[]; mode: GameMode; lives: number; hunterIds: string[]; seed: number; world?: World }
export interface FloorItem { id: number; kind: ItemKind | BonusKind; bonus: boolean; x: number; z: number; level: number }
export interface Trap { id: number; x: number; z: number; level: number; placedAt: number; expireAt: number }
interface NoiseRec { id: number; x: number; z: number; level: number; t0: number; ttl: number; size: number; kind: string }
interface Stats { steps: number; traps: number; trapsPlaced: number; nearMiss: number; dropped: number; pings: number; catches: number; fastest: number }
interface Action { kind: string; id: string; start: number; dur: number; x: number; z: number }

export class MP {
  role: 'survivor' | 'hunter' = 'survivor';
  hk?: HunterKind;
  x = 0; z = 0; y = 0; level = 1; yaw = 0; pitch = 0;
  lives = 3; st: 'alive' | 'resp' | 'elim' | 'esc' = 'alive';
  respawnAt = 0; buffUntil = 0; slowUntil = 0; frozenUntil = 0; blindUntil = 0; immuneUntil = 0; lockUntil = 0;
  inv: ItemKind[] = []; bonus: BonusKind | null = null;
  hide: { spot: string; phase: 'enter' | 'in' | 'leave'; until: number } | null = null;
  travel: { id: string; toB: boolean; until: number } | null = null;
  action: Action | null = null;
  lastAttack = -99; spawnedAt = 0;
  lastSeq = 0; budget = 0.1; queue: Cmd[] = []; lag = 0; stealth = false; speedNow = 0; stepAcc = 0; glassAcc = 0; hStepAcc = 0;
  anim = ''; animUntil = 0; useHeld = false; lastPing = -99; lastDropN = -1;
  hist: { t: number; x: number; z: number }[] = [];
  out: Ev[] = [];
  connected = true; dcAt = 0; abandoned = false;
  stats: Stats = { steps: 0, traps: 0, trapsPlaced: 0, nearMiss: 0, dropped: 0, pings: 0, catches: 0, fastest: Infinity };
  escaped = false;
  constructor(public id: string, public name: string, public isBot: boolean, public slot: number) {}
  get radius() { return this.role === 'hunter' ? HUNTER_RADIUS : SURVIVOR_RADIUS; }
  get eye() { return this.role === 'hunter' ? HUNTER_EYE : SURVIVOR_EYE; }
}

export function speedOf(p: MP, t: number, stealth: boolean): number {
  let s = p.role === 'hunter' ? HUNTER_SPEED : SURVIVOR_SPEED;
  if (p.role === 'survivor' && t < p.buffUntil) s *= BUFF_SPEED_MULT;
  if (t < p.slowUntil) s *= SLOW_MULT;
  if (stealth) s *= STEALTH_MULT;
  return s;
}

export class Match {
  t = 0;
  phase: 'freeze' | 'running' | 'ended' = 'freeze';
  players: MP[] = [];
  byId = new Map<string, MP>();
  world: World;
  rng: Rng;
  mode: GameMode;
  lives: number;
  items: FloorItem[] = [];
  traps: Trap[] = [];
  trapReadyAt = 0;
  noise: NoiseRec[] = [];
  front = { cut: false, unlocked: false, open: false, progress: 0 };
  car = { fuel: false, started: false, windowEnd: 0, boarded: [] as string[], departed: false };
  doorOpen = new Set<string>();
  spotOcc = new Map<string, string>();
  spotSeen = new Map<string, { by: Set<string>; until: number }>();
  evId = 1; nextId = 1;
  results: Results | null = null;
  escapedCount = 0;
  brains = new Map<string, BotBrain>();
  need: number;
  matchStartT = FREEZE_S;
  private hunterCache = new Map<string, Float64Array>();
  isOpen = (id: string) => this.doorOpen.has(id);

  constructor(opts: MatchOpts) {
    this.world = opts.world ?? getWorld();
    this.rng = makeRng(opts.seed);
    this.mode = opts.mode;
    this.lives = Math.max(1, Math.min(5, opts.lives));
    this.need = escapeNeeded(opts.mode);
    for (const ip of opts.players) {
      const p = new MP(ip.id, ip.name, ip.isBot, ip.slot);
      this.players.push(p); this.byId.set(p.id, p);
    }
    let hi = 0;
    for (const p of this.players) {
      if (opts.hunterIds.includes(p.id)) {
        p.role = 'hunter'; p.hk = hi === 0 ? 'warden' : 'raven';
        const sp = HUNTER_SPAWNS[hi % HUNTER_SPAWNS.length];
        p.x = sp.x; p.z = sp.z; p.level = sp.level; p.yaw = Math.PI; // face the front door (+z)... yaw=PI looks toward +z
        hi++;
      }
    }
    const surv = this.players.filter((p) => p.role === 'survivor');
    const spawns = pickSpawns(this.world, this.rng, this.hunterPositions(), surv.length);
    surv.forEach((p, i) => { this.placeSpawn(p, spawns[i].x, spawns[i].z, spawns[i].level); p.lives = this.lives; });
    for (const p of this.players) { resolveLevelY(p); if (p.isBot) this.brains.set(p.id, new BotBrain(p.id)); }
    this.spawnItems();
  }

  // ---------------------------------------------------------------- setup helpers
  private placeSpawn(p: MP, x: number, z: number, level: number) {
    p.x = x; p.z = z; p.level = level; resolveLevelY(p);
    p.buffUntil = this.t + BUFF_S; p.slowUntil = 0; p.spawnedAt = this.t;
    p.yaw = this.rng() * Math.PI * 2; p.hist.length = 0;
  }
  private spawnItems() {
    const { essentials, bonus } = rollItems(this.world, this.rng);
    for (const e of essentials) this.items.push({ id: this.nextId++, kind: e.kind, bonus: false, x: e.pt.x, z: e.pt.z, level: e.pt.level });
    for (const b of bonus) this.items.push({ id: this.nextId++, kind: b.kind, bonus: true, x: b.pt.x, z: b.pt.z, level: b.pt.level });
  }
  hunters() { return this.players.filter((p) => p.role === 'hunter'); }
  survivors() { return this.players.filter((p) => p.role === 'survivor'); }
  hunterPositions() {
    const h = this.hunters();
    if (h.length) return h.map((p) => ({ x: p.x, z: p.z, level: p.level }));
    return HUNTER_SPAWNS.map((s) => ({ x: s.x, z: s.z, level: s.level }));
  }
  inPlay(p: MP) { return p.role === 'survivor' && (p.st === 'alive' || p.st === 'resp'); }
  shielded(p: MP) { return p.role === 'survivor' && p.st === 'alive' && this.t < p.buffUntil; }
  hunterFrozenNow(p: MP) { return p.role === 'hunter' && (this.phase === 'freeze' || this.t < p.frozenUntil); }
  hiddenIn(p: MP) { return !!p.hide && p.hide.phase === 'in'; }
  matchTimeLeft() { return Math.max(0, FREEZE_S + MATCH_S - this.t); }

  // ---------------------------------------------------------------- events & noise
  private ev(p: MP, e: Omit<Ev, 'id'>) { if (p.out.length < 250) p.out.push({ id: this.evId++, ...e }); }
  private emitAll(e: Omit<Ev, 'id'>, filter?: (p: MP) => boolean) {
    const id = this.evId++;
    for (const p of this.players) if (!filter || filter(p)) if (p.out.length < 250) p.out.push({ id, ...e });
  }
  /** Noise made by a survivor: a hunter-only fading map marker (never carries a player id). */
  addNoise(x: number, z: number, level: number, loud: 1 | 2 | 3, kind: string) {
    if (this.t < FREEZE_S) return; // start-of-match suppression
    const j = 1.2 + loud * 0.9;
    const n: NoiseRec = {
      id: this.nextId++, x: x + (this.rng() - 0.5) * 2 * j, z: z + (this.rng() - 0.5) * 2 * j, level, t0: this.t,
      ttl: loud === 1 ? NOISE_FADE_S.quiet : loud === 2 ? NOISE_FADE_S.normal : NOISE_FADE_S.loud, size: loud, kind,
    };
    this.noise.push(n);
    const sp = { k: 'noise', s: kind, x: n.x, z: n.z, l: level, n: loud };
    for (const h of this.hunters()) this.ev(h, sp);
  }
  /** Positional sound for survivors (what a player could hear). */
  sfx(kind: string, x: number, z: number, level: number, loud: number, exceptId?: string, onlyTeam = false) {
    const range = HEAR_RANGE * (0.6 + loud * 0.4);
    for (const p of this.players) {
      if (p.id === exceptId || p.role !== 'survivor') continue;
      if (onlyTeam && false) continue;
      let d = Math.hypot(p.x - x, p.z - z) + Math.abs(p.level - level) * 6;
      if (d > range) continue;
      const occ = p.level !== level || !hasLOS(p.x, p.z, x, z, level, this.isOpen, this.world.map);
      d = Math.max(d, 0);
      this.ev(p, { k: 'sfx', s: kind, x: x + (this.rng() - 0.5) * 1.6, z: z + (this.rng() - 0.5) * 1.6, l: level, n: loud, q: occ ? 'o' : '' });
    }
  }
  /** Sound produced by a survivor action: hunters get a marker, survivors hear it. */
  survivorSound(p: MP, kind: string, loud: 1 | 2 | 3, x = p.x, z = p.z) {
    this.addNoise(x, z, p.level, loud, kind);
    this.sfx(kind, x, z, p.level, loud, p.id);
  }
  /** Sound produced by a hunter action (only survivors hear it). */
  hunterSound(p: MP, kind: string, loud: number) { this.sfx(kind, p.x, p.z, p.level, loud, p.id); }

  // ---------------------------------------------------------------- input
  pushCmds(id: string, cmds: Cmd[]) {
    const p = this.byId.get(id);
    if (!p) return;
    for (const c of cmds.slice(0, 12)) {
      if (!c || !Number.isFinite(c.seq) || !Number.isFinite(c.dt) || !Number.isFinite(c.yaw) || !Number.isFinite(c.pitch)) continue;
      if (!Number.isFinite(c.mx) || !Number.isFinite(c.mz) || !Number.isFinite(c.f)) continue;
      const last = p.queue.length ? p.queue[p.queue.length - 1].seq : p.lastSeq;
      if (c.seq <= last) continue; // replay / duplicate guard
      p.queue.push({
        seq: Math.floor(c.seq), dt: Math.max(0, Math.min(0.1, c.dt)), mx: Math.max(-1, Math.min(1, c.mx)), mz: Math.max(-1, Math.min(1, c.mz)),
        yaw: c.yaw % (Math.PI * 200), pitch: Math.max(-1.5, Math.min(1.5, c.pitch)), f: c.f | 0, lag: Math.max(0, Math.min(500, Number(c.lag) || 0)),
      });
    }
    while (p.queue.length > 90) p.queue.shift();
  }

  /** Applies one command. `use` is the movement time budget (seconds) granted to it. */
  applyCmd(p: MP, c: Cmd, use: number) {
    if (this.phase === 'ended') return;
    p.lastSeq = Math.max(p.lastSeq, c.seq);
    p.yaw = c.yaw; p.pitch = c.pitch; p.lag = c.lag ?? 0;
    const stealth = !!(c.f & F.STEALTH);
    p.stealth = stealth;
    const t = this.t;
    const canMove = p.st === 'alive' && !p.hide && !p.travel && t >= p.lockUntil && !this.hunterFrozenNow(p);
    let moved = 0;
    if (canMove && use > 0 && (c.mx !== 0 || c.mz !== 0)) {
      let mx = c.mx, mz = c.mz;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; }
      const spd = speedOf(p, t, stealth);
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const dx = (fx * mz + rx * mx) * spd * use, dz = (fz * mz + rz * mx) * spd * use;
      const ox = p.x, oz = p.z;
      moveBody(p, dx, dz, p.radius, this.isOpen, this.world.map);
      moved = Math.hypot(p.x - ox, p.z - oz);
      p.speedNow = moved / use;
      this.onMoved(p, moved, stealth);
    } else p.speedNow = 0;
    if (moved > 0.02 && p.action) this.cancelAction(p);
    // flags
    const held = !!(c.f & F.USE_HELD);
    p.useHeld = held;
    if (p.action && !held) this.cancelAction(p);
    if (c.f & F.USE_PRESS) this.interactPress(p);
    if (c.f & F.ATTACK) this.attack(p);
    if (c.f & F.TRAP) this.placeTrap(p);
    if (c.f & F.BONUS) this.useBonus(p);
  }

  private onMoved(p: MP, moved: number, stealth: boolean) {
    if (p.role === 'survivor') {
      if (this.hiddenIn(p)) return;
      p.stepAcc += moved;
      if (!stealth && p.stepAcc >= STEP_NOISE_DIST) {
        p.stepAcc = 0; p.stats.steps++;
        this.survivorSound(p, 'step', 1);
      }
      // broken glass is loud even when sneaking
      for (const g of GLASS_PATCHES) {
        if (g.level === p.level && Math.hypot(g.x - p.x, g.z - p.z) < g.r) {
          p.glassAcc += moved;
          if (p.glassAcc > 1.4) { p.glassAcc = 0; this.survivorSound(p, 'glass', 3); }
        }
      }
    } else {
      p.hStepAcc += moved;
      if (p.hStepAcc >= 2.0 && !stealth) { p.hStepAcc = 0; this.hunterSound(p, 'hstep', 2); }
      else if (p.hStepAcc >= 3.2) { p.hStepAcc = 0; this.hunterSound(p, 'hstep', 1); }
    }
  }

  // ---------------------------------------------------------------- interaction
  findTarget(p: MP): { kind: string; id: string; dur: number; dist: number } | null {
    if (p.st !== 'alive' || p.travel) return null;
    if (p.role === 'hunter' && (this.phase !== 'running' || this.t < p.frozenUntil)) return null;
    if (p.role === 'survivor' && p.hide) return p.hide.phase === 'in' ? { kind: 'unhide', id: p.hide.spot, dur: 0, dist: 0 } : null;
    const cands: { kind: string; id: string; dur: number; dist: number }[] = [];
    const map = this.world.map;
    if (p.role === 'survivor') {
      for (const it of this.items) {
        if (it.level !== p.level) continue;
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        if (d < 1.8 && (it.bonus ? !p.bonus : p.inv.length < 2)) cands.push({ kind: 'pickup', id: String(it.id), dur: 0, dist: d });
      }
      for (const h of map.hides) {
        if (h.level !== p.level) continue;
        const d = Math.hypot(h.stand.x - p.x, h.stand.z - p.z);
        if (d < 1.4 && !this.spotOcc.has(h.id)) cands.push({ kind: 'hide', id: h.id, dur: 0, dist: d + 0.4 });
      }
      for (const ps of map.passages) {
        for (const [end, pt] of [['a', ps.a], ['b', ps.b]] as const) {
          if (pt.level !== p.level) continue;
          if (end === 'b' && ps.oneWay) continue;
          const d = Math.hypot(pt.x - p.x, pt.z - p.z);
          if (d < 1.5) cands.push({ kind: 'passage', id: `${ps.id}:${end}`, dur: 0, dist: d });
        }
      }
      for (const tr of this.traps) {
        if (tr.level !== p.level) continue;
        const d = Math.hypot(tr.x - p.x, tr.z - p.z);
        if (d < 1.6) cands.push({ kind: 'disarm', id: String(tr.id), dur: DISARM_S, dist: d });
      }
      if (p.level === 1) {
        const df = Math.hypot(FRONT_DOOR_POS.x - p.x, FRONT_DOOR_POS.z - p.z);
        if (df < 2.8 && !this.front.open) {
          if (!this.front.cut && p.inv.includes('bolt')) cands.push({ kind: 'cutChain', id: 'front', dur: CUT_CHAIN_S, dist: df - 1 });
          else if (!this.front.unlocked && p.inv.includes('frontKey')) cands.push({ kind: 'unlock', id: 'front', dur: UNLOCK_S, dist: df - 1 });
          else if (this.front.cut && this.front.unlocked) cands.push({ kind: 'openFront', id: 'front', dur: 0, dist: df - 1 });
          else cands.push({ kind: 'frontInfo', id: 'front', dur: 0, dist: df - 1 });
        }
        const dc = Math.hypot(CAR_POS.x - p.x, CAR_POS.z - p.z);
        if (!this.car.departed) {
          if (dc < 3.4) {
            if (!this.car.fuel && p.inv.includes('fuel')) cands.push({ kind: 'fuel', id: 'car', dur: FUEL_S, dist: dc - 1 });
            else if (this.car.fuel && !this.car.started && p.inv.includes('carKey')) cands.push({ kind: 'startCar', id: 'car', dur: CAR_START_S, dist: dc - 1 });
            else if (!this.car.started) cands.push({ kind: 'carInfo', id: 'car', dur: 0, dist: dc - 1 });
          }
          if (this.car.started && this.t < this.car.windowEnd && dc <= CAR_BOARD_RANGE && !this.car.boarded.includes(p.id)) cands.push({ kind: 'board', id: 'car', dur: 0, dist: dc - 2 });
        }
      }
    } else {
      for (const h of map.hides) {
        if (h.level !== p.level) continue;
        const d = Math.hypot(h.stand.x - p.x, h.stand.z - p.z);
        if (d < 1.9) {
          const seen = this.spotSeen.get(h.id);
          const fast = seen && this.t < seen.until && seen.by.has(p.id);
          cands.push({ kind: 'search', id: h.id, dur: fast ? 0.4 : HUNTER_SEARCH_S, dist: d + 0.3 });
        }
      }
    }
    for (const d of map.doors) {
      if (d.level !== p.level || d.kind !== 'door') continue;
      const dist = Math.hypot(d.x - p.x, d.z - p.z);
      if (dist < INTERACT_RANGE) cands.push({ kind: 'door', id: d.id, dur: 0, dist: dist + 0.3 });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.dist - b.dist);
    return cands[0];
  }

  interactPress(p: MP) {
    if (p.action) return;
    const tg = this.findTarget(p);
    if (!tg) return;
    if (tg.dur > 0) {
      p.action = { kind: tg.kind, id: tg.id, start: this.t, dur: tg.dur, x: p.x, z: p.z };
      p.anim = tg.kind === 'search' ? 'door' : 'use'; p.animUntil = this.t + tg.dur;
      if (tg.kind === 'cutChain') this.survivorSound(p, 'cut', 3);
      return;
    }
    this.performInstant(p, tg.kind, tg.id);
  }
  cancelAction(p: MP) { if (p.action) { p.action = null; p.anim = ''; p.animUntil = 0; } }

  private performInstant(p: MP, kind: string, id: string) {
    const t = this.t;
    switch (kind) {
      case 'pickup': {
        const i = this.items.findIndex((it) => String(it.id) === id);
        if (i < 0) return;
        const it = this.items[i];
        if (it.bonus) { if (p.bonus) return; p.bonus = it.kind as BonusKind; } else { if (p.inv.length >= 2) return; p.inv.push(it.kind as ItemKind); }
        this.items.splice(i, 1);
        p.anim = 'pickup'; p.animUntil = t + 0.6;
        this.ev(p, { k: 'pickup', s: it.kind });
        break;
      }
      case 'hide': this.doHide(p, id); break;
      case 'unhide': if (p.hide && p.hide.phase === 'in') { p.hide.phase = 'leave'; p.hide.until = t + HIDE_ANIM_S; p.anim = 'hide'; p.animUntil = t + HIDE_ANIM_S; } break;
      case 'passage': this.doPassage(p, id); break;
      case 'door': this.toggleDoor(p, id); break;
      case 'openFront':
        if (this.front.cut && this.front.unlocked && !this.front.open) {
          this.front.open = true; this.doorOpen.add('front'); p.anim = 'door'; p.animUntil = t + 0.8;
          this.survivorSound(p, 'door', 3); this.emitAll({ k: 'frontOpen' });
        }
        break;
      case 'board':
        if (this.car.started && t < this.car.windowEnd && !this.car.boarded.includes(p.id) && this.car.boarded.length < 3) { this.car.boarded.push(p.id); this.ev(p, { k: 'boarded' }); }
        break;
      default: break;
    }
  }

  private toggleDoor(p: MP, id: string) {
    const d = this.world.map.doorById.get(id);
    if (!d || d.kind !== 'door' || d.level !== p.level) return;
    const open = this.doorOpen.has(id);
    if (open) {
      for (const o of this.players) {
        if (o.st !== 'alive' || o.level !== d.level) continue;
        if (Math.abs(o.x - d.x) < (d.axis === 'x' ? d.w / 2 + 0.3 : 0.7) && Math.abs(o.z - d.z) < (d.axis === 'x' ? 0.7 : d.w / 2 + 0.3)) return; // someone standing in the doorway
      }
      this.doorOpen.delete(id);
    } else this.doorOpen.add(id);
    p.anim = 'door'; p.animUntil = this.t + 0.6;
    const loud = d.noisy ? 3 : 2;
    if (p.role === 'survivor') this.survivorSound(p, 'door', loud, d.x, d.z);
    else this.sfx('door', d.x, d.z, d.level, loud, p.id);
    this.emitAll({ k: 'door', s: id, n: open ? 0 : 1 }, (q) => Math.hypot(q.x - d.x, q.z - d.z) < 45);
  }

  private doHide(p: MP, spotId: string) {
    const h = this.world.map.hides.find((s) => s.id === spotId);
    if (!h || this.spotOcc.has(h.id) || p.hide) return;
    p.hide = { spot: h.id, phase: 'enter', until: this.t + HIDE_ANIM_S };
    this.spotOcc.set(h.id, p.id);
    p.anim = 'hide'; p.animUntil = this.t + HIDE_ANIM_S;
    // Fairness: a hunter that watches the entry animation can pull the survivor out quickly.
    const by = new Set<string>();
    for (const hu of this.hunters()) {
      if (hu.level === p.level && Math.hypot(hu.x - p.x, hu.z - p.z) < 30 && hasLOS(hu.x, hu.z, p.x, p.z, p.level, this.isOpen, this.world.map)) by.add(hu.id);
    }
    this.spotSeen.set(h.id, { by, until: this.t + HIDE_ANIM_S + 3 });
  }
  private freeSpot(p: MP) {
    if (p.hide) { if (this.spotOcc.get(p.hide.spot) === p.id) this.spotOcc.delete(p.hide.spot); p.hide = null; }
  }
  private placeAtStand(p: MP, h: HideSpot) { p.x = h.stand.x; p.z = h.stand.z; p.level = h.level; resolveLevelY(p); }

  doPassage(p: MP, key: string) {
    const [pid, end] = key.split(':');
    const ps = this.world.map.passages.find((q) => q.id === pid);
    if (!ps || p.role !== 'survivor' || p.travel) return; // hunters can never use passages
    if (end === 'b' && ps.oneWay) return;
    const from = end === 'a' ? ps.a : ps.b;
    if (from.level !== p.level || Math.hypot(from.x - p.x, from.z - p.z) > 2) return;
    p.travel = { id: ps.id, toB: end === 'a', until: this.t + ps.dur };
    p.anim = 'crawl'; p.animUntil = this.t + ps.dur;
    this.survivorSound(p, ps.kind === 'chute' ? 'chute0' : 'door', ps.kind === 'crawl' ? 1 : 2);
  }
  private finishPassage(p: MP, ps: Passage, toB: boolean) {
    const dest = toB ? ps.b : ps.a;
    const n = nearestNode(this.world.nav, dest.x, dest.z, dest.level, 4);
    p.x = n >= 0 ? this.world.nav.x[n] : dest.x; p.z = n >= 0 ? this.world.nav.z[n] : dest.z; p.level = dest.level;
    resolveLevelY(p);
    p.travel = null; p.anim = ''; p.animUntil = 0;
    if (ps.kind === 'chute') this.survivorSound(p, 'chute', 3);
    else this.survivorSound(p, 'door', ps.kind === 'crawl' ? 1 : 2);
  }

  private completeAction(p: MP, a: Action) {
    p.action = null; p.anim = ''; p.animUntil = 0;
    const t = this.t;
    switch (a.kind) {
      case 'cutChain':
        if (p.inv.includes('bolt') && !this.front.cut) { p.inv.splice(p.inv.indexOf('bolt'), 1); this.front.cut = true; this.survivorSound(p, 'cut', 3); this.emitAll({ k: 'chainCut' }); }
        break;
      case 'unlock':
        if (p.inv.includes('frontKey') && !this.front.unlocked) { p.inv.splice(p.inv.indexOf('frontKey'), 1); this.front.unlocked = true; this.survivorSound(p, 'unlock', 3); this.emitAll({ k: 'unlocked' }); }
        break;
      case 'fuel':
        if (p.inv.includes('fuel') && !this.car.fuel) { p.inv.splice(p.inv.indexOf('fuel'), 1); this.car.fuel = true; this.survivorSound(p, 'fuel', 3); this.emitAll({ k: 'fueled' }); }
        break;
      case 'startCar':
        if (p.inv.includes('carKey') && this.car.fuel && !this.car.started) {
          p.inv.splice(p.inv.indexOf('carKey'), 1);
          this.car.started = true; this.car.windowEnd = t + CAR_WINDOW_S; this.car.boarded = [p.id];
          this.doorOpen.add('garage');
          this.survivorSound(p, 'car', 3, CAR_POS.x, CAR_POS.z); this.addNoise(CAR_POS.x, CAR_POS.z, 1, 3, 'car');
          this.emitAll({ k: 'carStart' });
        }
        break;
      case 'disarm': {
        const i = this.traps.findIndex((tr) => String(tr.id) === a.id);
        if (i >= 0) {
          const tr = this.traps[i]; this.traps.splice(i, 1);
          this.survivorSound(p, 'disarm', 2, tr.x, tr.z);
          this.emitAll({ k: 'trapGone', n: tr.id });
        }
        break;
      }
      case 'search': {
        const spot = this.world.map.hides.find((s) => s.id === a.id);
        const occ = this.spotOcc.get(a.id);
        const v = occ ? this.byId.get(occ) : undefined;
        if (spot && v && v.hide) {
          this.freeSpot(v); this.placeAtStand(v, spot);
          v.lockUntil = t + 1.0; v.anim = 'stunned'; v.animUntil = t + 1.0;
          this.ev(v, { k: 'pulled' });
          this.ev(p, { k: 'found' });
          this.hunterSound(p, 'door', 2);
        } else this.ev(p, { k: 'empty' });
        break;
      }
      default: break;
    }
  }

  // ---------------------------------------------------------------- hunter actions
  private posAt(p: MP, tt: number): { x: number; z: number } {
    const h = p.hist;
    if (!h.length || tt >= h[h.length - 1].t) return { x: p.x, z: p.z };
    if (tt <= h[0].t) return { x: h[0].x, z: h[0].z };
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].t <= tt) {
        const a = h[i - 1], b = h[i]; const k = (tt - a.t) / Math.max(1e-6, b.t - a.t);
        return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
      }
    }
    return { x: p.x, z: p.z };
  }

  /** Validated melee attack. Returns the caught survivor (or null). */
  attack(h: MP): MP | null {
    if (h.role !== 'hunter' || this.phase !== 'running' || this.t < h.frozenUntil || h.st !== 'alive') return null;
    if (this.t - h.lastAttack < ATTACK_CD - 1e-6) return null;
    h.lastAttack = this.t; h.anim = 'attack'; h.animUntil = this.t + 0.5;
    h.stats.fastest = h.stats.fastest; // (kept for clarity)
    const lagS = Math.min(LAG_COMP_MAX_MS, h.lag || 0) / 1000;
    let best: MP | null = null, bd = Infinity;
    for (const s of this.players) {
      if (s.role !== 'survivor' || s.st !== 'alive' || this.shielded(s) || this.hiddenIn(s) || s.travel || s.level !== h.level) continue;
      const pos = this.posAt(s, this.t - lagS);
      const d = Math.hypot(pos.x - h.x, pos.z - h.z);
      if (d > ATTACK_RANGE) continue;
      if (d > 0.4) { // must be roughly in front
        const fx = -Math.sin(h.yaw), fz = -Math.cos(h.yaw);
        if (((pos.x - h.x) * fx + (pos.z - h.z) * fz) / d < 0.2) continue;
      }
      if (!hasLOS(h.x, h.z, pos.x, pos.z, h.level, this.isOpen, this.world.map)) continue;
      if (d < bd) { bd = d; best = s; }
    }
    if (best) this.catchSurvivor(best, h);
    return best;
  }

  catchSurvivor(s: MP, h: MP) {
    const t = this.t;
    s.lives -= 1; h.stats.catches++;
    h.stats.fastest = Math.min(h.stats.fastest, t - s.spawnedAt);
    this.cancelAction(s); this.freeSpot(s); s.travel = null;
    // drop carried objective items at a safe reachable spot near the catch
    const spot = dropSpot(this.world, s.x, s.z, s.level);
    for (const k of s.inv) this.items.push({ id: this.nextId++, kind: k, bonus: false, x: spot.x, z: spot.z, level: spot.level });
    if (s.bonus) this.items.push({ id: this.nextId++, kind: s.bonus, bonus: true, x: spot.x, z: spot.z, level: spot.level });
    s.inv = []; s.bonus = null;
    s.slowUntil = 0;
    this.emitAll({ k: 'catch', p: s.id, q: h.id, x: s.x, y: s.y, z: s.z, l: s.level, n: s.lives });
    if (s.lives > 0) { s.st = 'resp'; s.respawnAt = t + RESPAWN_S; } else s.st = 'elim';
    this.checkEnd();
  }

  placeTrap(h: MP): boolean {
    if (h.role !== 'hunter' || this.phase !== 'running' || this.t < h.frozenUntil || h.st !== 'alive') return false;
    if (this.t < this.trapReadyAt || this.traps.length >= TRAP_MAX) { this.ev(h, { k: 'trapDenied', s: 'cooldown' }); return false; }
    const x = h.x - Math.sin(h.yaw) * 1.4, z = h.z - Math.cos(h.yaw) * 1.4;
    const reject = (why: string) => { this.ev(h, { k: 'trapDenied', s: why }); return false; };
    if (!circleFree(x, z, 0.35, h.level, this.isOpen, this.world.map)) return reject('blocked');
    if (trapForbidden(this.world, x, z, h.level)) return reject('forbidden');
    for (const s of this.players) if (s.role === 'survivor' && s.st === 'alive' && this.shielded(s) && s.level === h.level && Math.hypot(s.x - x, s.z - z) < 1.2) return reject('shield');
    for (const tr of this.traps) if (tr.level === h.level && Math.hypot(tr.x - x, tr.z - z) < 1.5) return reject('near');
    const tr: Trap = { id: this.nextId++, x, z, level: h.level, placedAt: this.t, expireAt: this.t + TRAP_LIFE_S };
    this.traps.push(tr);
    this.trapReadyAt = this.t + TRAP_COOLDOWN_S;
    h.stats.trapsPlaced++; h.anim = 'trap'; h.animUntil = this.t + 0.9;
    this.hunterSound(h, 'trapSet', 1);
    return true;
  }

  private effectReject(msg: string, p: MP) { this.ev(p, { k: 'bonusDenied', s: msg }); return false; }
  useBonus(p: MP): boolean {
    if (p.role !== 'survivor' || p.st !== 'alive' || !p.bonus || this.phase !== 'running' || p.hide || p.travel) return false;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    let target: MP | null = null, bd = Infinity;
    for (const h of this.hunters()) {
      if (h.level !== p.level) continue;
      const d = Math.hypot(h.x - p.x, h.z - p.z);
      if (d > BONUS_RANGE || d < 0.01) continue;
      if (((h.x - p.x) * fx + (h.z - p.z) * fz) / d < BONUS_AIM_DOT) continue;
      if (!hasLOS(p.x, p.z, h.x, h.z, p.level, this.isOpen, this.world.map)) continue;
      if (d < bd) { bd = d; target = h; }
    }
    if (!target) return this.effectReject('noTarget', p);
    if (this.t < target.immuneUntil || this.t < target.frozenUntil || this.t < target.blindUntil) return this.effectReject('immune', p);
    const kind = p.bonus; p.bonus = null;
    if (kind === 'freeze') { target.frozenUntil = this.t + FREEZE_S_EFFECT; target.immuneUntil = target.frozenUntil + EFFECT_IMMUNITY_S; this.cancelAction(target); }
    else { target.blindUntil = this.t + FLASH_S_EFFECT; target.immuneUntil = target.blindUntil + EFFECT_IMMUNITY_S; }
    p.anim = 'use'; p.animUntil = this.t + 0.6;
    this.survivorSound(p, 'bonus', 1);
    this.emitAll({ k: 'effect', p: target.id, s: kind as string, q: p.id });
    return true;
  }

  handleDrop(id: string, slot: number, n: number) {
    const p = this.byId.get(id);
    if (!p || p.role !== 'survivor' || p.st !== 'alive' || p.hide || p.travel) return;
    if (!Number.isFinite(n) || n <= p.lastDropN) return; // duplicate / replay guard
    p.lastDropN = n;
    let kind: ItemKind | BonusKind | null = null, bonus = false;
    if (slot === 2) { kind = p.bonus; bonus = true; if (kind) p.bonus = null; }
    else if (slot === 0 || slot === 1) { kind = p.inv[slot] ?? null; if (kind) p.inv.splice(slot, 1); }
    if (!kind) return;
    let x = p.x - Math.sin(p.yaw) * 0.9, z = p.z - Math.cos(p.yaw) * 0.9;
    if (!circleFree(x, z, 0.3, p.level, this.isOpen, this.world.map)) { const d = dropSpot(this.world, p.x, p.z, p.level); x = d.x; z = d.z; }
    this.items.push({ id: this.nextId++, kind, bonus, x, z, level: p.level });
    p.stats.dropped++;
    this.survivorSound(p, 'drop', 1);
  }

  handlePing(id: string, kind: PingKind, x: number, z: number, level: number) {
    const p = this.byId.get(id);
    if (!p || p.role !== 'survivor' || p.st !== 'alive' || !PING_KINDS.includes(kind)) return;
    if (this.t - p.lastPing < PING_COOLDOWN_S) return;
    if (![x, z, level].every(Number.isFinite) || Math.hypot(x - p.x, z - p.z) > 90) return;
    p.lastPing = this.t; p.stats.pings++;
    // team-only: never delivered to hunters
    this.emitAll({ k: 'ping', p: p.id, s: kind, x, z, l: level }, (q) => q.role === 'survivor');
  }

  setConnected(id: string, v: boolean) {
    const p = this.byId.get(id); if (!p) return;
    p.connected = v; if (!v) p.dcAt = this.t; else p.abandoned = false;
  }

  // ---------------------------------------------------------------- tick
  tick(dt: number) {
    if (this.phase === 'ended') return;
    this.t += dt;
    const t = this.t;
    if (this.phase === 'freeze' && t >= FREEZE_S) {
      this.phase = 'running';
      this.emitAll({ k: 'release' });
    }
    if (this.phase === 'running' && t >= FREEZE_S + MATCH_S) { this.end('hunters', 'time'); return; }

    for (const p of this.players) {
      // reconnect grace -> bot takeover after 30 s
      if (!p.isBot && !p.connected && !p.abandoned && t - p.dcAt > 30) { p.abandoned = true; this.brains.set(p.id, new BotBrain(p.id)); }
      const brain = this.brains.get(p.id);
      if (brain && (p.isBot || p.abandoned)) {
        const c = brain.think(this, p, dt);
        if (c) p.queue.push(c);
      }
      // movement queue with a time budget (anti speed-hack): a command may only consume real elapsed time
      p.budget = Math.min(0.3, p.budget + dt * 1.2);
      let backlog = 0;
      for (const c of p.queue) backlog += c.dt;
      while (p.queue.length) {
        const c = p.queue[0];
        if (backlog > 0.6) { p.queue.shift(); backlog -= c.dt; this.applyCmd(p, c, 0); continue; }
        if (c.dt > p.budget + 1e-9) break; // wait for more budget next tick
        p.queue.shift(); backlog -= c.dt; p.budget -= c.dt;
        this.applyCmd(p, c, c.dt);
      }
      if (!p.connected && !p.abandoned) p.speedNow = 0;
      this.updateState(p);
      p.hist.push({ t, x: p.x, z: p.z });
      while (p.hist.length && p.hist[0].t < t - HISTORY_S) p.hist.shift();
      if ((p.isBot || p.abandoned) && p.out.length) p.out.length = 0;
    }
    this.updateTraps();
    this.updateCar();
    this.updateExits();
    this.noise = this.noise.filter((n) => t - n.t0 < n.ttl);
    // near-miss stat
    for (const s of this.survivors()) {
      if (s.st !== 'alive') continue;
      for (const h of this.hunters()) if (h.level === s.level && Math.hypot(h.x - s.x, h.z - s.z) < NEAR_MISS_R) { s.stats.nearMiss += dt; break; }
    }
    this.checkEnd();
  }

  private updateState(p: MP) {
    const t = this.t;
    if (p.animUntil && t >= p.animUntil) { p.anim = ''; p.animUntil = 0; }
    if (p.hide) {
      const spot = this.world.map.hides.find((s) => s.id === p.hide!.spot)!;
      if (p.hide.phase === 'enter' && t >= p.hide.until) { p.hide.phase = 'in'; p.x = spot.cx; p.z = spot.cz; p.level = spot.level; resolveLevelY(p); }
      else if (p.hide.phase === 'leave' && t >= p.hide.until) { this.freeSpot(p); this.placeAtStand(p, spot); }
    }
    if (p.travel && t >= p.travel.until) {
      const ps = this.world.map.passages.find((q) => q.id === p.travel!.id)!;
      this.finishPassage(p, ps, p.travel.toB);
    }
    if (p.action) {
      if (t - p.action.start >= p.action.dur) this.completeAction(p, p.action);
      else if (!p.useHeld && p.isBot === false && false) this.cancelAction(p);
    }
    if (p.st === 'resp' && t >= p.respawnAt) this.respawn(p);
  }

  private respawn(p: MP) {
    const hunters = this.hunterPositions();
    const occupied: string[] = [];
    for (const s of this.survivors()) {
      if (s === p || s.st !== 'alive') continue;
      let bz = '', bd = 25;
      for (const sp of this.world.spawns) { const d = Math.hypot(sp.x - s.x, sp.z - s.z) + (sp.level === s.level ? 0 : 50); if (d < bd) { bd = d; bz = sp.zone; } }
      if (bz) occupied.push(bz);
    }
    let sp;
    try { sp = pickSpawns(this.world, this.rng, hunters, 1, occupied)[0]; } catch { sp = this.world.spawns.reduce((a, b) => (Math.min(...hunters.map((h) => Math.hypot(b.x - h.x, b.z - h.z))) > Math.min(...hunters.map((h) => Math.hypot(a.x - h.x, a.z - h.z))) ? b : a)); }
    p.st = 'alive'; this.placeSpawn(p, sp.x, sp.z, sp.level);
    p.anim = 'respawn'; p.animUntil = this.t + 1.0; p.action = null;
    this.ev(p, { k: 'respawn' });
    for (const o of this.survivors()) if (o !== p) this.ev(o, { k: 'respawnOther', p: p.id });
  }

  private updateTraps() {
    const t = this.t;
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const tr = this.traps[i];
      if (t >= tr.expireAt) { this.traps.splice(i, 1); this.emitAll({ k: 'trapGone', n: tr.id }); continue; }
      for (const s of this.survivors()) {
        if (s.st !== 'alive' || s.level !== tr.level || this.shielded(s) || s.hide || s.travel) continue;
        if (t < s.slowUntil) continue; // slows never stack
        if (Math.hypot(s.x - tr.x, s.z - tr.z) < TRAP_TRIGGER_R) {
          s.slowUntil = t + SLOW_S; s.stats.traps++;
          this.traps.splice(i, 1);
          this.survivorSound(s, 'trap', 3, tr.x, tr.z);
          this.emitAll({ k: 'trapTrig', p: s.id, n: tr.id, x: tr.x, z: tr.z, l: tr.level }, (q) => q.role === 'hunter' || q.id === s.id || Math.hypot(q.x - tr.x, q.z - tr.z) < 30);
          break;
        }
      }
    }
  }

  private updateCar() {
    if (!this.car.started || this.car.departed || this.t < this.car.windowEnd) return;
    this.car.departed = true;
    const riders = this.car.boarded.map((id) => this.byId.get(id)!).filter((p) => p && p.st === 'alive');
    this.emitAll({ k: 'carEscape', n: riders.length });
    for (const p of riders) this.escape(p, 'car');
  }
  private updateExits() {
    if (!this.front.open) return;
    for (const s of this.survivors()) {
      if (s.st === 'alive' && s.level === 1 && s.z > 13.3 && s.z < 18 && Math.abs(s.x) < 2.6 && !s.hide) this.escape(s, 'front');
    }
  }
  private escape(p: MP, via: string) {
    if (p.st !== 'alive') return;
    this.cancelAction(p); this.freeSpot(p);
    const spot = dropSpot(this.world, p.x, p.z, p.level);
    for (const k of p.inv) this.items.push({ id: this.nextId++, kind: k, bonus: false, x: spot.x, z: spot.z, level: spot.level });
    p.inv = []; p.bonus = null;
    p.st = 'esc'; p.escaped = true; this.escapedCount++;
    this.emitAll({ k: 'escape', p: p.id, s: via });
    this.checkEnd();
  }

  checkEnd() {
    if (this.phase === 'ended') return;
    const surv = this.survivors();
    const esc = surv.filter((s) => s.st === 'esc').length;
    const alive = surv.filter((s) => s.st === 'alive' || s.st === 'resp').length;
    if (esc >= this.need) { this.end('survivors', 'escaped'); return; }
    if (esc + alive < this.need) this.end('hunters', alive === 0 && esc === 0 ? 'eliminated' : 'unreachable');
  }

  end(winner: 'survivors' | 'hunters', reason: Results['reason']) {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    for (const p of this.players) { p.queue.length = 0; p.speedNow = 0; this.cancelAction(p); }
    const players: PlayerStat[] = this.players.map((p) => ({
      id: p.id, name: p.name, bot: p.isBot, role: p.role, hk: p.hk, slot: p.slot, st: p.st, lives: p.lives, color: SLOT_COLORS[p.slot % 4],
      steps: p.stats.steps, traps: p.stats.traps, trapsPlaced: p.stats.trapsPlaced, nearMiss: Math.round(p.stats.nearMiss * 10) / 10, dropped: p.stats.dropped,
      pings: p.stats.pings, catches: p.stats.catches, escaped: p.escaped, fastest: Number.isFinite(p.stats.fastest) ? Math.round(p.stats.fastest * 10) / 10 : -1,
    }));
    const awards: Award[] = [];
    const sv = players.filter((p) => p.role === 'survivor'), hv = players.filter((p) => p.role === 'hunter');
    const best = (arr: PlayerStat[], f: (p: PlayerStat) => number, min = false, thr = 0.0001) => {
      let b: PlayerStat | null = null;
      for (const p of arr) { const v = f(p); if (!b || (min ? v < f(b) : v > f(b))) b = p; }
      return b && (min || f(b) >= thr) ? b : null;
    };
    const add = (key: string, p: PlayerStat | null, v: number) => { if (p) awards.push({ key, pid: p.id, name: p.name, value: v }); };
    if (sv.length) {
      const a = best(sv, (p) => p.steps, true); add('silent', a, a?.steps ?? 0);
      const b = best(sv, (p) => p.traps, false, 1); add('trapMagnet', b, b?.traps ?? 0);
      const c = best(sv, (p) => p.nearMiss, false, 1); add('closeCall', c, c?.nearMiss ?? 0);
      const d = best(sv, (p) => p.dropped + p.pings, false, 1); add('teamPlayer', d, d ? d.dropped + d.pings : 0);
    }
    if (hv.length) {
      const e = best(hv, (p) => p.trapsPlaced, false, 1); add('trapMaster', e, e?.trapsPlaced ?? 0);
      const f = best(hv.filter((p) => p.fastest >= 0), (p) => p.fastest, true); add('fastCatch', f, f?.fastest ?? 0);
    }
    this.results = {
      winner, reason, players, awards, duration: Math.round(Math.max(0, this.t - FREEZE_S)),
      escaped: this.survivors().filter((s) => s.escaped).map((s) => s.id),
      eliminated: this.survivors().filter((s) => s.st === 'elim').map((s) => s.id),
    };
    this.emitAll({ k: 'end', s: winner });
  }

  // ---------------------------------------------------------------- snapshots
  dangerLevel(s: MP): number {
    let best = 99;
    for (const h of this.hunters()) {
      const d = Math.hypot(h.x - s.x, h.z - s.z) + Math.abs(h.level - s.level) * 3;
      best = Math.min(best, d);
    }
    return best < 5 ? 3 : best < 10 ? 2 : best < 15 ? 1 : 0;
  }

  canSee(a: MP, b: MP): boolean {
    if (a.level !== b.level) return false;
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d > VIEW_RANGE) return false;
    return hasLOS(a.x, a.z, b.x, b.z, a.level, this.isOpen, this.world.map);
  }

  private view(p: MP): PlayerView {
    return {
      id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, level: p.level, st: p.st,
      hide: p.hide ? (p.hide.phase === 'in' ? 2 : 1) : 0, anim: p.anim, spd: Math.round(p.speedNow * 100) / 100,
      buff: this.shielded(p) ? Math.max(0, p.buffUntil - this.t) : 0, frozen: this.t < p.frozenUntil, blind: this.t < p.blindUntil,
      slow: this.t < p.slowUntil, stealth: p.stealth,
    };
  }

  roster(): RosterEntry[] {
    return this.players.map((p) => ({ id: p.id, name: p.name, bot: p.isBot, slot: p.slot, role: p.role, hk: p.hk, lives: p.lives, st: p.st, color: SLOT_COLORS[p.slot % 4] }));
  }

  snapshotFor(id: string): Snap | null {
    const me = this.byId.get(id);
    if (!me) return null;
    const t = this.t;
    const isHunter = me.role === 'hunter';
    const spectating = !isHunter && me.st !== 'alive';
    const others: PlayerView[] = [];
    const viewers = spectating ? this.survivors().filter((s) => s.st === 'alive') : [me];
    for (const o of this.players) {
      if (o === me) continue;
      if (o.role === me.role) { // teammates are always visible
        if (o.st === 'alive' || (o.st === 'resp' && false)) others.push(this.view(o));
        continue;
      }
      if (o.st !== 'alive' || o.travel || this.hiddenIn(o)) continue;
      if (viewers.some((v) => this.canSee(v, o))) others.push(this.view(o));
    }
    const doors: Snap['doors'] = [];
    for (const d of this.world.map.doors) {
      if (Math.hypot(d.x - me.x, d.z - me.z) < 45) doors.push({ id: d.id, o: this.doorOpen.has(d.id) });
    }
    const items: Snap['items'] = [];
    for (const it of this.items) {
      if (it.level !== me.level) continue;
      const d = Math.hypot(it.x - me.x, it.z - me.z);
      if (d < 3 || (d < 26 && hasLOS(me.x, me.z, it.x, it.z, me.level, this.isOpen, this.world.map))) items.push({ id: it.id, kind: it.kind, x: it.x, z: it.z, level: it.level, bonus: it.bonus });
    }
    const traps: Snap['traps'] = [];
    for (const tr of this.traps) {
      const ok = isHunter || (tr.level === me.level && Math.hypot(tr.x - me.x, tr.z - me.z) < 20 && hasLOS(me.x, me.z, tr.x, tr.z, me.level, this.isOpen, this.world.map));
      if (ok) traps.push({ id: tr.id, x: tr.x, z: tr.z, level: tr.level, left: tr.expireAt - t });
    }
    const noise: NoiseView[] = isHunter && me.st === 'alive'
      ? this.noise.map((n) => ({ id: n.id, x: n.x, z: n.z, level: n.level, size: n.size, age: t - n.t0, ttl: n.ttl, kind: n.kind })) : [];
    const self: SelfView = {
      ...this.view(me),
      lives: me.lives, respawnIn: me.st === 'resp' ? Math.max(0, me.respawnAt - t) : 0,
      buffLeft: this.shielded(me) ? Math.max(0, me.buffUntil - t) : 0, slowLeft: Math.max(0, me.slowUntil - t),
      inv: me.inv.slice(), bonus: me.bonus, action: me.action ? { kind: me.action.kind, p: Math.min(1, (t - me.action.start) / me.action.dur) } : null,
      prompt: (() => { const g = this.findTarget(me); return g ? { kind: g.kind, id: g.id, dur: g.dur } : null; })(),
      danger: me.role === 'survivor' && me.st === 'alive' ? this.dangerLevel(me) : 0,
      lastSeq: me.lastSeq, atkCd: Math.max(0, ATTACK_CD - (t - me.lastAttack)), trapCd: Math.max(0, this.trapReadyAt - t), trapsActive: this.traps.length,
      blindLeft: Math.max(0, me.blindUntil - t), freezeLeft: Math.max(0, me.frozenUntil - t), immuneLeft: Math.max(0, me.immuneUntil - t),
      travelP: me.travel ? 1 - (me.travel.until - t) / Math.max(0.1, this.world.map.passages.find((q) => q.id === me.travel!.id)!.dur) : undefined,
    };
    if (isHunter && t < me.blindUntil) {
      // audio landmark cue toward the nearest exit (never a player position)
      const df = Math.hypot(FRONT_DOOR_POS.x - me.x, FRONT_DOOR_POS.z - me.z), dc = Math.hypot(CAR_POS.x - me.x, CAR_POS.z - me.z);
      self.landmark = df < dc ? { x: FRONT_DOOR_POS.x, z: FRONT_DOOR_POS.z } : { x: CAR_POS.x, z: CAR_POS.z };
    }
    const ev = me.out; me.out = [];
    return {
      tm: t, phase: this.phase, freezeLeft: Math.max(0, FREEZE_S - t), timeLeft: this.phase === 'freeze' ? MATCH_S : this.matchTimeLeft(),
      you: self, others, roster: this.roster(), doors, items, traps, noise,
      front: { cut: this.front.cut, unlocked: this.front.unlocked, open: this.front.open },
      car: { fuel: this.car.fuel, started: this.car.started, window: Math.max(0, this.car.windowEnd - t), boarded: this.car.boarded.length },
      escaped: this.escapedCount, need: this.need, mode: this.mode, ev, results: this.results ?? undefined,
    };
  }
}
