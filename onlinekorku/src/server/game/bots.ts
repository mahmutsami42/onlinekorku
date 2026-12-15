// Server-side bots. They produce ordinary input commands, so they obey exactly the same speed, noise, buff
// and interaction rules as humans. They only perceive what a player could: line of sight within view range,
// noise markers (hunters only) and the public map layout (no hidden positions, no item cheating).
import { F, type Cmd } from '../../shared/protocol';
import { VIEW_RANGE } from '../../shared/constants';
import { distancesFrom, findPath, nearestNode } from '../../shared/nav';
import { hasLOS } from '../../shared/collision';
import { CAR_POS, FRONT_DOOR_POS, ITEM_SPAWNS } from '../../shared/map';
import type { Match, MP } from './match';

const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);

export class BotBrain {
  seq = 1;
  path: number[] = [];
  pi = 0;
  goalKey = '';
  repathAt = 0;
  lastPos = { x: 0, z: 0, t: 0 };
  stuck = 0;
  visited = new Set<number>();
  searched = new Map<string, number>();
  investigated = new Set<number>();
  lastThreat = { x: 0, z: 0, t: -99, level: 1 };
  pressAt = 0;
  patrolGoal: { x: number; z: number; level: number } | null = null;
  exploreIdx = -1;
  fleeGoal = -1;
  hideTarget: string | null = null;
  hiddenSince = 0;
  bonusAt = 0;
  constructor(public id: string) {}

  private cmd(p: MP, dt: number, mz: number, yaw: number, f = 0): Cmd {
    return { seq: this.seq++, dt, mx: 0, mz, yaw, pitch: 0, f, lag: 0 };
  }

  think(m: Match, p: MP, dt: number): Cmd | null {
    if (m.phase === 'ended') return null;
    const idle = this.cmd(p, dt, 0, p.yaw);
    if (p.st !== 'alive') return idle;
    if (p.role === 'survivor') return this.survivor(m, p, dt, idle);
    return this.hunter(m, p, dt, idle);
  }

  // ------------------------------------------------------------------ navigation
  private goTo(m: Match, p: MP, x: number, z: number, level: number, survivor: boolean) {
    const key = `${Math.round(x)}:${Math.round(z)}:${level}`;
    if (key === this.goalKey && m.t < this.repathAt && this.path.length) return;
    const a = nearestNode(m.world.nav, p.x, p.z, p.level, 6), b = nearestNode(m.world.nav, x, z, level, 8);
    const path = a >= 0 && b >= 0 ? findPath(m.world.nav, a, b, survivor) : null;
    this.path = path ?? []; this.pi = 0; this.goalKey = key; this.repathAt = m.t + 1.5;
    if (!path) this.visited.add(this.exploreIdx);
  }
  /** Returns [yaw, hasTarget] for the next waypoint. */
  private follow(m: Match, p: MP): { yaw: number; done: boolean } {
    const nav = m.world.nav;
    while (this.pi < this.path.length) {
      const n = this.path[this.pi];
      const d = Math.hypot(nav.x[n] - p.x, nav.z[n] - p.z);
      if (d < 0.8 && (nav.level[n] === p.level || d < 0.5)) this.pi++; else break;
    }
    if (this.pi >= this.path.length) return { yaw: p.yaw, done: true };
    const n = this.path[this.pi];
    return { yaw: yawTo(nav.x[n] - p.x, nav.z[n] - p.z), done: false };
  }
  private checkStuck(m: Match, p: MP) {
    if (m.t - this.lastPos.t > 1.2) {
      const moved = Math.hypot(p.x - this.lastPos.x, p.z - this.lastPos.z);
      this.stuck = moved < 0.25 && this.path.length > 0 && !p.action ? this.stuck + 1 : 0;
      this.lastPos = { x: p.x, z: p.z, t: m.t };
      if (this.stuck >= 2) { this.path = []; this.goalKey = ''; this.exploreIdx = -1; this.patrolGoal = null; this.stuck = 0; }
    }
  }
  private doorFlag(m: Match, p: MP): number {
    if (m.t < this.pressAt) return 0;
    for (const d of m.world.map.doors) {
      if (d.level !== p.level || d.kind !== 'door' || m.doorOpen.has(d.id)) continue;
      const dx = d.x - p.x, dz = d.z - p.z, dist = Math.hypot(dx, dz);
      if (dist < 1.7 && (dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) / Math.max(0.01, dist) > 0.4) {
        const tg = m.findTarget(p);
        if (tg && tg.kind === 'door') { this.pressAt = m.t + 0.7; return F.USE_PRESS | F.USE_HELD; }
      }
    }
    return 0;
  }

  // ------------------------------------------------------------------ survivor
  private survivor(m: Match, p: MP, dt: number, idle: Cmd): Cmd {
    const t = m.t;
    if (p.action) return { ...idle, f: F.USE_HELD };
    if (p.hide || p.travel) {
      if (p.hide && p.hide.phase === 'in') {
        if (m.dangerLevel(p) === 0) { if (!this.hiddenSince) this.hiddenSince = t; if (t - this.hiddenSince > 6) { this.hiddenSince = 0; return { ...idle, f: F.USE_PRESS | F.USE_HELD }; } }
        else this.hiddenSince = 0;
      }
      return idle;
    }
    this.checkStuck(m, p);
    // perceive hunters
    let threat: MP | null = null, td = Infinity;
    for (const h of m.hunters()) {
      if (m.canSee(p, h)) { const d = Math.hypot(h.x - p.x, h.z - p.z); if (d < td) { td = d; threat = h; } }
    }
    if (threat) this.lastThreat = { x: threat.x, z: threat.z, t, level: threat.level };
    const recent = t - this.lastThreat.t < 5;
    // use bonus item on a close hunter
    if (threat && p.bonus && td < 9 && t > this.bonusAt) {
      this.bonusAt = t + 1.2;
      return this.cmd(p, dt, 0, yawTo(threat.x - p.x, threat.z - p.z), F.BONUS);
    }
    if (threat || (recent && m.dangerLevel(p) >= 2)) {
      // hide if a spot is very close and the hunter is not adjacent
      if (!threat || td > 7) {
        for (const h of m.world.map.hides) {
          if (h.level !== p.level || m.spotOcc.has(h.id)) continue;
          if (Math.hypot(h.stand.x - p.x, h.stand.z - p.z) < 6) {
            this.goTo(m, p, h.stand.x, h.stand.z, h.level, false);
            const tg = m.findTarget(p);
            if (tg && tg.kind === 'hide' && tg.id === h.id) return { ...idle, f: F.USE_PRESS | F.USE_HELD };
            const fl = this.follow(m, p);
            return this.cmd(p, dt, fl.done ? 0 : 1, fl.yaw, this.doorFlag(m, p));
          }
        }
      }
      // flee along the path that maximises hunter-distance
      if (this.fleeGoal < 0 || t > this.repathAt) {
        const nav = m.world.nav;
        const me = nearestNode(nav, p.x, p.z, p.level, 6);
        const src = threat ?? { x: this.lastThreat.x, z: this.lastThreat.z, level: this.lastThreat.level };
        const hn = nearestNode(nav, src.x, src.z, src.level, 8);
        if (me >= 0 && hn >= 0) {
          const dm = distancesFrom(nav, me, false).dist, dh = distancesFrom(nav, hn, false).dist;
          let best = -1, bs = -Infinity;
          for (let i = 0; i < 70; i++) {
            const c = Math.floor(m.rng() * nav.x.length);
            if (!isFinite(dm[c]) || dm[c] > 45 || m.world.comp[c] !== m.world.main) continue;
            const sc = dh[c] - dm[c] * 1.1;
            if (sc > bs) { bs = sc; best = c; }
          }
          if (best >= 0) { this.fleeGoal = best; this.goalKey = ''; this.goTo(m, p, nav.x[best], nav.z[best], nav.level[best], false); }
        }
        this.repathAt = t + 1.2; if (this.fleeGoal >= 0) this.fleeGoal = this.fleeGoal;
        if (t > this.repathAt - 0.01) this.fleeGoal = -1;
      }
      const fl = this.follow(m, p);
      return this.cmd(p, dt, fl.done ? 0 : 1, fl.done && threat ? yawTo(p.x - threat.x, p.z - threat.z) : fl.yaw, this.doorFlag(m, p));
    }
    this.fleeGoal = -1;

    // ---- objectives
    const tg = m.findTarget(p);
    const want = (k: string) => tg && tg.kind === k;
    if (want('cutChain') || want('unlock') || want('fuel') || want('startCar') || want('openFront') || want('board')) return { ...idle, f: F.USE_PRESS | F.USE_HELD };
    if (tg && tg.kind === 'pickup') return { ...idle, f: F.USE_PRESS | F.USE_HELD };
    let goal: { x: number; z: number; level: number } | null = null;
    // items in view
    let bi = Infinity;
    for (const it of m.items) {
      if (it.level !== p.level) continue;
      if (it.bonus ? p.bonus : p.inv.length >= 2) continue;
      const d = Math.hypot(it.x - p.x, it.z - p.z);
      if (d < 26 && d < bi && (d < 3 || hasLOS(p.x, p.z, it.x, it.z, p.level, m.isOpen, m.world.map))) { bi = d; goal = { x: it.x, z: it.z, level: it.level }; }
    }
    if (!goal) {
      const has = (k: string) => p.inv.includes(k as never);
      if (m.car.started && t < m.car.windowEnd && !m.car.boarded.includes(p.id)) goal = { x: CAR_POS.x - 2, z: CAR_POS.z, level: 1 };
      else if (m.front.cut && m.front.unlocked) goal = m.front.open ? { x: 0, z: 14.6, level: 1 } : { x: FRONT_DOOR_POS.x, z: FRONT_DOOR_POS.z - 1.4, level: 1 };
      else if ((has('bolt') && !m.front.cut) || (has('frontKey') && !m.front.unlocked)) goal = { x: FRONT_DOOR_POS.x, z: FRONT_DOOR_POS.z - 1.4, level: 1 };
      else if ((has('fuel') && !m.car.fuel) || (has('carKey') && m.car.fuel && !m.car.started)) goal = { x: CAR_POS.x - 2.2, z: CAR_POS.z, level: 1 };
    }
    if (!goal) {
      // explore the public list of possible item locations
      if (this.exploreIdx < 0 || this.visited.has(this.exploreIdx)) {
        let best = -1, bd = Infinity;
        ITEM_SPAWNS.forEach((s, i) => {
          if (this.visited.has(i)) return;
          const d = Math.hypot(s.x - p.x, s.z - p.z) + (s.level === p.level ? 0 : 12) + m.rng() * 20;
          if (d < bd) { bd = d; best = i; }
        });
        if (best < 0) { this.visited.clear(); best = Math.floor(m.rng() * ITEM_SPAWNS.length); }
        this.exploreIdx = best;
      }
      const s = ITEM_SPAWNS[this.exploreIdx];
      if (Math.hypot(s.x - p.x, s.z - p.z) < 3.5 && s.level === p.level) { this.visited.add(this.exploreIdx); this.exploreIdx = -1; this.path = []; return idle; }
      goal = { x: s.x, z: s.z, level: s.level };
    }
    this.goTo(m, p, goal.x, goal.z, goal.level, false);
    const fl = this.follow(m, p);
    const sneak = m.dangerLevel(p) >= 2 && m.rng() < 0.02;
    return this.cmd(p, dt, fl.done ? 0 : 1, fl.yaw, this.doorFlag(m, p) | (sneak ? F.STEALTH : 0));
  }

  // ------------------------------------------------------------------ hunter
  private hunter(m: Match, p: MP, dt: number, idle: Cmd): Cmd {
    const t = m.t;
    if (m.phase !== 'running' || t < p.frozenUntil) return { ...idle, yaw: p.yaw + 0.01 };
    if (p.action) return { ...idle, f: F.USE_HELD };
    this.checkStuck(m, p);
    let target: MP | null = null, td = Infinity;
    for (const s of m.survivors()) {
      if (s.st !== 'alive' || m.hiddenIn(s) || s.travel) continue;
      if (m.canSee(p, s)) { const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < td) { td = d; target = s; } }
    }
    if (target) {
      const yaw = yawTo(target.x - p.x, target.z - p.z);
      if (td < 1.3 && t - p.lastAttack >= 1.2) return this.cmd(p, dt, 0, yaw, F.ATTACK);
      let f = this.doorFlag(m, p);
      if (td > 4 && m.trapReadyAt <= t && m.traps.length < 3 && m.rng() < 0.01) f |= F.TRAP;
      if (td < 6) return this.cmd(p, dt, 1, yaw, f);
      this.goTo(m, p, target.x, target.z, target.level, false);
      const fl = this.follow(m, p);
      return this.cmd(p, dt, fl.done ? 1 : 1, fl.done ? yaw : fl.yaw, f);
    }
    // search hiding spots near an investigated noise
    const tg = m.findTarget(p);
    if (tg && tg.kind === 'search') {
      const last = this.searched.get(tg.id) ?? -99;
      if (t - last > 25) { this.searched.set(tg.id, t); return { ...idle, f: F.USE_PRESS | F.USE_HELD }; }
    }
    // follow noise markers (only what a hunter player can see on the map)
    let best: { id: number; x: number; z: number; level: number } | null = null, bd = Infinity;
    for (const n of m.noise) {
      if (this.investigated.has(n.id)) continue;
      const d = Math.hypot(n.x - p.x, n.z - p.z) + (n.level === p.level ? 0 : 15);
      if (d < bd) { bd = d; best = n; }
    }
    let gx = 0, gz = 0, gl = 1, have = false;
    if (best) {
      gx = best.x; gz = best.z; gl = best.level; have = true;
      if (Math.hypot(best.x - p.x, best.z - p.z) < 3 && best.level === p.level) {
        this.investigated.add(best.id);
        for (const h of m.world.map.hides) if (h.level === p.level && Math.hypot(h.cx - best.x, h.cz - best.z) < 9 && (this.searched.get(h.id) ?? -99) < t - 25) { this.patrolGoal = { x: h.stand.x, z: h.stand.z, level: h.level }; break; }
        have = false;
      }
    }
    if (!have) {
      if (!this.patrolGoal || Math.hypot(this.patrolGoal.x - p.x, this.patrolGoal.z - p.z) < 2.5) {
        const s = ITEM_SPAWNS[Math.floor(m.rng() * ITEM_SPAWNS.length)];
        this.patrolGoal = { x: s.x, z: s.z, level: s.level };
      }
      gx = this.patrolGoal.x; gz = this.patrolGoal.z; gl = this.patrolGoal.level;
    }
    let flags = this.doorFlag(m, p);
    if (m.trapReadyAt <= t && m.traps.length < 3 && m.rng() < 0.004) flags |= F.TRAP;
    this.goTo(m, p, gx, gz, gl, false);
    const fl = this.follow(m, p);
    void VIEW_RANGE;
    return this.cmd(p, dt, fl.done ? 0 : 1, fl.yaw, flags);
  }
}
