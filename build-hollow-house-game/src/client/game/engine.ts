'use client';
// Client game engine: Three.js renderer, client-side prediction + server reconciliation, remote interpolation (~100 ms),
// first-person camera, avatars, effects and audio hooks. All gameplay decisions stay on the server.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BOUND_WARN, HUNTER_EYE, HUNTER_RADIUS, HUNTER_SPEED, LEVEL_Y, SURVIVOR_EYE, SURVIVOR_RADIUS, SURVIVOR_SPEED, type PingKind, PING_KINDS, PING_LIFE_S } from '../../shared/constants';
import { circleFree, moveBody, resolveLevelY, type Body } from '../../shared/collision';
import { CAR_POS, EXITS, GLASS_PATCHES, HUNTER_SPAWNS, SURVIVOR_SPAWNS, getMap, inHouse, roomAt } from '../../shared/map';
import { F, type Cmd, type Ev, type NoiseView, type PlayerView, type RosterEntry, type SelfView, type Snap, type TrapView } from '../../shared/protocol';
import { groundY, outdoorSurface } from '../../shared/terrain';
import { t } from '../../shared/strings';
import { getAudio } from '../audio/audio';
import type { Net } from '../network/net';
import { Avatar, FpArms, createAvatar } from './avatars';
import { Input } from './input';
import { QUALITY, getSettings, type Settings } from './settings';
import { labelTexture } from './textures';
import { applyModelOverrides, registerAudioOverrides } from './assets';
import { buildWorld, makeItemMesh, makeTrapMesh, type World } from './world';

export interface HudState {
  ready: boolean; snap: Snap | null; role: 'survivor' | 'hunter'; hk?: 'warden' | 'raven'; slot: number; locked: boolean; oob: boolean; specName: string | null;
  pos: { x: number; z: number; level: number; yaw: number }; pingOpen: boolean; pingSel: number; caption: string | null; fps: number; calls: number;
  prompt: { kind: string; id: string; dur: number } | null; dead: boolean; touch: boolean; ping: boolean;
}
export type ToastTone = 'info' | 'good' | 'bad' | 'warn';
interface Buf { t: number; v: PlayerView }
interface AvEntry { av: Avatar; kind: string; stepAcc: number; lx: number; lz: number; lastSeen: number }

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
function lerpAngle(a: number, b: number, k: number) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; }

export function surfaceAtPos(level: number, x: number, z: number): string {
  for (const g of GLASS_PATCHES) if (g.level === level && Math.hypot(g.x - x, g.z - z) < g.r) return 'glass';
  if (level === 1 && !inHouse(x, z)) return outdoorSurface(x, z);
  return roomAt(level, x, z)?.floor ?? 'wood';
}

export class GameEngine {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera; composer: EffectComposer | null = null;
  world: World; input = new Input(); audio = getAudio();
  me: Body = { x: 0, z: 0, y: 0, level: 1 }; errX = 0; errZ = 0; yaw = 0;
  pending: (Cmd & { sent?: boolean })[] = []; seq = 0; sending = false; lastSend = 0; rtt = 60; dropN = 0;
  snap: Snap | null = null; snapAt = 0; offset: number | null = null; lastEv = 0;
  buffers = new Map<string, Buf[]>(); avatars = new Map<string, AvEntry>(); roster = new Map<string, RosterEntry>();
  items = new Map<number, THREE.Group>(); traps = new Map<number, THREE.Group>(); doorOpen = new Map<string, boolean>();
  pings: { sprite: THREE.Sprite; until: number }[] = [];
  fx: { obj: THREE.Object3D; life: number; max: number; vel?: THREE.Vector3; kind: string }[] = [];
  fp: FpArms | null = null; fpKey = '';
  preview: THREE.Group; previewOk = false;
  raf = 0; last = 0; running = false; hudT = 0; fpsAcc = { n: 0, t: 0, fps: 60 };
  bob = 0; stepAcc = 0; shake = 0; crouchK = 0; carT = 0; cueT = 0; captionUntil = 0; caption: string | null = null;
  specIdx = 0; resizeObs: ResizeObserver | null = null; settings: Settings;
  pingSel = -1; bound = false; gotFirst = false; lastReleased = false; ended = false;
  onHud: (h: HudState) => void = () => {}; onToast: (s: string, tone: ToastTone) => void = () => {};
  onEscape: () => void = () => {}; onPingWheel: (open: boolean) => void = () => {}; onMapToggle: () => void = () => {};
  trapGhostMat = new THREE.MeshBasicMaterial({ color: '#46ff8a', transparent: true, opacity: 0.4, depthWrite: false });

  constructor(public canvas: HTMLCanvasElement, public net: Net) {
    this.settings = getSettings();
    const Q = QUALITY[this.settings.quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.settings.quality !== 'low', powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.pixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = this.settings.quality === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, 1, 0.08, 700); this.scene.add(this.camera);
    this.scene.background = new THREE.Color('#bfe0f5');
    this.world = buildWorld(this.scene, this.settings.quality);
    this.preview = makeTrapMesh(); this.preview.visible = false; this.preview.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = this.trapGhostMat; }); this.scene.add(this.preview);
    if (Q.bloom) {
      this.composer = new EffectComposer(this.renderer); this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.2, 0.7, 0.93)); this.composer.addPass(new OutputPass());
    }
    this.input.touchMode = ('ontouchstart' in window) && window.matchMedia('(pointer: coarse)').matches;
    this.input.attach(canvas);
    this.input.sens = this.settings.sens; this.input.onDrop = (s) => this.drop(s);
    this.input.onPingWheel = (o) => this.onPingWheel(o); this.input.onMapToggle = () => this.onMapToggle();
    this.input.onLockChange = (l) => { if (!l && this.running && !this.ended) this.onEscape(); this.emitHud(); };
    this.audio.onCaption = (k) => { if (!this.settings.captions) return; const key = `cap.${k}`; const s = t(key); if (s !== key) { this.caption = s; this.captionUntil = performance.now() + 2500; } };
    void applyModelOverrides(this.world); void registerAudioOverrides((k, u) => this.audio.registerSample(k, u));
    this.resize(); window.addEventListener('resize', this.resize);
    this.resizeObs = new ResizeObserver(() => this.resize()); this.resizeObs.observe(canvas);
  }
  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.composer?.setSize(w, h);
  };
  applySettings(s: Settings) {
    this.settings = s; this.camera.fov = s.fov; this.camera.updateProjectionMatrix(); this.input.sens = s.sens; this.audio.apply(s);
  }
  start() { this.running = true; this.last = performance.now(); const loop = (n: number) => { if (!this.running) return; this.raf = requestAnimationFrame(loop); this.frame(n); }; this.raf = requestAnimationFrame(loop); }
  stop() {
    this.running = false; cancelAnimationFrame(this.raf); this.input.detach(); window.removeEventListener('resize', this.resize); this.resizeObs?.disconnect();
    this.world.dispose(); this.composer?.dispose(); this.renderer.dispose();
  }

  // ------------------------------------------------------------------ network input
  get role(): 'survivor' | 'hunter' { return this.roster.get(this.net.pid)?.role ?? 'survivor'; }
  handleSnap(s: Snap) {
    const now = performance.now() / 1000;
    const est = s.tm - now; this.offset = this.offset === null ? est : (Math.abs(est - this.offset) > 1 ? est : this.offset * 0.92 + est * 0.08);
    this.snap = s; this.snapAt = now;
    for (const r of s.roster) this.roster.set(r.id, r);
    for (const o of s.others) { let b = this.buffers.get(o.id); if (!b) { b = []; this.buffers.set(o.id, b); } b.push({ t: s.tm, v: o }); while (b.length > 2 && b[0].t < s.tm - 1.2) b.shift(); }
    // reconcile own prediction
    const y = s.you;
    if (!this.gotFirst) { this.me = { x: y.x, z: y.z, y: y.y, level: y.level }; this.gotFirst = true; this.yaw = this.input.yaw = y.yaw; }
    this.pending = this.pending.filter((c) => c.seq > y.lastSeq);
    const old = { x: this.me.x, z: this.me.z };
    this.me = { x: y.x, z: y.z, y: y.y, level: y.level };
    if (this.canMove()) for (const c of this.pending) this.predict(c);
    const dx = old.x - this.me.x, dz = old.z - this.me.z;
    if (Math.hypot(dx, dz) > 3.5) { this.errX = 0; this.errZ = 0; } else { this.errX += dx; this.errZ += dz; }
    this.doorOpen.clear(); for (const d of s.doors) this.doorOpen.set(d.id, d.o);
    this.handleEvents(s.ev);
    if (s.phase === 'ended') this.ended = true;
  }
  private isOpen = (id: string) => this.doorOpen.get(id) ?? false;
  private canMove(): boolean {
    const s = this.snap; if (!s) return false;
    const y = s.you; const el = performance.now() / 1000 - this.snapAt;
    if (y.st !== 'alive' || y.hide !== 0 || y.travelP !== undefined || s.phase === 'ended') return false;
    if (this.role === 'hunter' && (s.phase === 'freeze' || el < y.freezeLeft)) return false;
    return true;
  }
  private speedFor(stealth: boolean): number {
    const y = this.snap!.you; const el = performance.now() / 1000 - this.snapAt;
    let s = this.role === 'hunter' ? HUNTER_SPEED : SURVIVOR_SPEED;
    if (this.role === 'survivor' && el < y.buffLeft) s *= 2;
    if (el < y.slowLeft) s *= 0.5;
    return stealth ? s * 0.5 : s;
  }
  private predict(c: Cmd) {
    if (c.mx === 0 && c.mz === 0) return;
    let { mx, mz } = c; const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    const spd = this.speedFor(!!(c.f & F.STEALTH));
    const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
    moveBody(this.me, (fx * mz + rx * mx) * spd * c.dt, (fz * mz + rz * mx) * spd * c.dt, this.role === 'hunter' ? HUNTER_RADIUS : SURVIVOR_RADIUS, this.isOpen);
  }
  drop(slot: number) { this.dropN = Math.max(this.dropN + 1, Date.now()); void this.net.send({ t: "drop", slot, n: this.dropN }); }
  sendPing(kind: PingKind) {
    if (!this.snap || this.snap.you.st !== 'alive' || this.role !== 'survivor') return;
    const pitch = this.input.pitch; const d = pitch < -0.06 ? Math.min(30, SURVIVOR_EYE / Math.tan(-pitch)) : 14;
    const x = this.me.x - Math.sin(this.input.yaw) * d, z = this.me.z - Math.cos(this.input.yaw) * d;
    void this.net.send({ t: 'ping', kind, x, z, level: this.me.level });
  }
  nextSpec() { this.specIdx++; }

  // ------------------------------------------------------------------ events
  private handleEvents(evs: Ev[]) {
    const me = this.net.pid; const A = this.audio;
    for (const e of evs) {
      if (e.id <= this.lastEv) continue; this.lastEv = e.id;
      const name = (id?: string) => (id ? this.roster.get(id)?.name ?? '?' : '?');
      const pos = e.x !== undefined && e.z !== undefined ? { x: e.x, y: (e.l === 1 || e.l === undefined ? groundY(e.x, e.z) : LEVEL_Y[e.l] ?? 0) + 1, z: e.z } : undefined;
      switch (e.k) {
        case 'noise': if (pos) A.play(e.s === 'step' ? 'step' : e.s ?? 'step', pos, { surface: surfaceAtPos(e.l ?? 1, pos.x, pos.z), vol: 0.8 }); break;
        case 'sfx': if (pos) A.play(e.s ?? 'step', pos, { occluded: e.q === 'o', surface: surfaceAtPos(e.l ?? 1, pos.x, pos.z) }); break;
        case 'release': A.play('growl'); this.onToast(t('hud.releaseCue'), 'warn'); break;
        case 'catch': {
          if (pos) { this.spawnHit(pos.x, pos.y, pos.z); A.play('hit', pos); }
          if (e.p === me) { this.shake = 1; } else if (e.q === me) this.shake = 0.5;
          this.onToast(t('toast.caught', { name: name(e.p) }), e.p === me ? 'bad' : 'warn'); break;
        }
        case 'escape': this.onToast(t('toast.escape', { name: name(e.p) }), 'good'); A.play('pickup'); break;
        case 'effect': A.play(e.s === 'freeze' ? 'freeze' : 'flash'); this.onToast(t(`toast.effect.${e.s}`, { name: name(e.q) }), 'good'); break;
        case 'ping': if (e.x !== undefined && e.z !== undefined && e.s && PING_KINDS.includes(e.s as PingKind)) this.addPing(e.s as PingKind, e.x, e.z, e.l ?? 1, name(e.p)); break;
        case 'pickup': A.play('pickup'); this.onToast(t('toast.pickup', { item: t(`item.${e.s}`) }), 'good'); break;
        case 'boarded': this.onToast(t('toast.boarded'), 'good'); break;
        case 'pulled': this.onToast(t('toast.pulled'), 'bad'); break;
        case 'found': this.onToast(t('toast.found'), 'good'); break;
        case 'empty': this.onToast(t('toast.empty'), 'info'); break;
        case 'trapDenied': this.onToast(t(`toast.trap${e.s}`), 'warn'); break;
        case 'bonusDenied': this.onToast(t(`toast.${e.s}`), 'warn'); break;
        case 'respawn': this.onToast(t('toast.respawned'), 'good'); A.play('respawn'); this.errX = this.errZ = 0; this.pending = []; break;
        case 'chainCut': this.onToast(t('toast.chainCut'), 'good'); break;
        case 'unlocked': this.onToast(t('toast.unlocked'), 'good'); A.play('unlockdone'); break;
        case 'fueled': this.onToast(t('toast.fueled'), 'good'); break;
        case 'carStart': this.onToast(t('toast.carStart'), 'warn'); break;
        case 'frontOpen': this.onToast(t('toast.frontOpen'), 'good'); break;
        case 'carEscape': this.carT = 0.001; this.onToast(t('toast.carEscape'), 'good'); break;
        case 'trapTrig': this.onToast(t('toast.trapTrig'), 'warn'); break;
        case 'trapGone': break;
        default: break;
      }
    }
  }
  private addPing(kind: PingKind, x: number, z: number, level: number, who: string) {
    const colors: Record<string, string> = { item: '#2fbf71', help: '#ff4d4d', flee: '#ffb020', warn: '#ffd23a', trap: '#ff5a3a' };
    const mat = new THREE.SpriteMaterial({ map: labelTexture(`${who}: ${t(`ping.${kind}`)}`, colors[kind]), depthTest: false, transparent: true });
    const sp = new THREE.Sprite(mat); sp.scale.set(2.6, 0.97, 1); sp.position.set(x, (level === 1 ? groundY(x, z) : LEVEL_Y[level]) + 1.9, z); sp.renderOrder = 998;
    this.scene.add(sp); this.pings.push({ sprite: sp, until: performance.now() / 1000 + PING_LIFE_S });
    this.audio.play('cue', undefined, { vol: 0.8 });
  }
  private spawnHit(x: number, y: number, z: number) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.32, 24), new THREE.MeshBasicMaterial({ color: '#ffe9a8', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.set(x, y, z); ring.userData.cam = true; this.scene.add(ring); this.fx.push({ obj: ring, life: 0.45, max: 0.45, kind: 'ring' });
    for (let i = 0; i < 14; i++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.04, 5, 4), new THREE.MeshBasicMaterial({ color: i % 2 ? '#ffd27a' : '#ff6a4a', transparent: true }));
      s.position.set(x, y, z); this.scene.add(s);
      this.fx.push({ obj: s, life: 0.6, max: 0.6, kind: 'spark', vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3 + 1, (Math.random() - 0.5) * 4) });
    }
  }

  // ------------------------------------------------------------------ frame
  private frame(nowMs: number) {
    const dt = Math.min(0.05, (nowMs - this.last) / 1000); this.last = nowMs;
    const time = nowMs / 1000;
    this.fpsAcc.n++; this.fpsAcc.t += dt; if (this.fpsAcc.t > 0.5) { this.fpsAcc.fps = this.fpsAcc.n / this.fpsAcc.t; this.fpsAcc.n = 0; this.fpsAcc.t = 0; }
    const s = this.snap;
    if (s) {
      this.stepLocal(dt, time, s);
      this.updateRemote(dt, time, s);
      this.updateObjects(dt, time, s);
    }
    // camera
    this.updateCamera(dt, time);
    this.world.update(dt, time, this.camera.position);
    this.world.shadowAt(this.camera.position);
    this.updateFx(dt, time);
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
    this.hudT += dt; if (this.hudT > 0.1) { this.hudT = 0; this.emitHud(); }
  }

  private stepLocal(dt: number, time: number, s: Snap) {
    const inp = this.input.frame();
    this.yaw = this.input.yaw;
    const y = s.you; const alive = y.st === 'alive';
    // ping wheel selection
    if (this.input.pingOpen) { this.pingSel = Math.hypot(this.input.pingVX, this.input.pingVY) > 22 ? Math.floor(((Math.atan2(this.input.pingVX, -this.input.pingVY) + Math.PI * 2) % (Math.PI * 2)) / ((Math.PI * 2) / 5) + 0.5) % 5 : -1; } else this.pingSel = -1;
    if (this.input.pingChoice !== null) { this.sendPing(PING_KINDS[this.input.pingChoice]); this.input.pingChoice = null; }
    if (alive && s.phase !== 'ended') {
      let f = 0;
      if (inp.stealth) f |= F.STEALTH; if (inp.useHeld) f |= F.USE_HELD; if (inp.usePress) f |= F.USE_PRESS; if (inp.attack) f |= F.ATTACK; if (inp.trap) f |= F.TRAP; if (inp.bonus) f |= F.BONUS;
      const cmd: Cmd & { sent?: boolean } = { seq: ++this.seq, dt, mx: inp.mx, mz: inp.mz, yaw: this.input.yaw, pitch: this.input.pitch, f, lag: Math.round(Math.min(150, this.rtt / 2 + 100)) };
      this.pending.push(cmd); if (this.pending.length > 120) this.pending.shift();
      const ox = this.me.x, oz = this.me.z;
      if (this.canMove()) this.predict(cmd); else resolveLevelY(this.me);
      const moved = Math.hypot(this.me.x - ox, this.me.z - oz);
      this.stepAcc += moved; this.bob += moved * 1.9;
      const hunter = this.role === 'hunter';
      const thresh = inp.stealth ? 1.5 : hunter ? 2.0 : 2.0;
      if (moved > 0 && this.stepAcc > thresh) { this.stepAcc = 0; this.audio.play(hunter ? 'hstep' : 'step', undefined, { surface: surfaceAtPos(this.me.level, this.me.x, this.me.z), vol: inp.stealth ? 0.2 : 0.7 }); }
      this.fp?.update(dt, moved / Math.max(dt, 0.001), inp.attack, inp.usePress, this.settings.reduceMotion);
      if (inp.attack && hunter && y.atkCd <= 0.05) this.shake = Math.max(this.shake, 0.25);
    } else if (!alive) { this.pending = []; }
    // flush network
    const nowS = performance.now();
    if (!this.sending && nowS - this.lastSend > 45) {
      const unsent = this.pending.filter((c) => !c.sent).slice(0, 12);
      if (unsent.length) {
        for (const c of unsent) c.sent = true;
        this.sending = true; this.lastSend = nowS;
        void this.net.send({ t: 'in', cmds: unsent.map(({ sent, ...c }) => { void sent; return c; }) }).then(() => { this.rtt = this.rtt * 0.8 + (performance.now() - nowS) * 0.2; this.sending = false; });
      }
    }
    // error smoothing
    const k = Math.exp(-dt * 9); this.errX *= k; this.errZ *= k;
    void time;
  }

  private sampleBuf(id: string, rt: number): { x: number; y: number; z: number; yaw: number; pitch: number; v: PlayerView } | null {
    const b = this.buffers.get(id); if (!b || !b.length) return null;
    let a = b[0], c = b[b.length - 1];
    if (rt >= c.t) { a = c; } else if (rt > a.t) { for (let i = b.length - 1; i > 0; i--) if (b[i - 1].t <= rt) { a = b[i - 1]; c = b[i]; break; } }
    const k = a === c ? 0 : Math.max(0, Math.min(1, (rt - a.t) / (c.t - a.t)));
    const lv = c.v;
    return { x: lerp(a.v.x, lv.x, k), y: lerp(a.v.y, lv.y, k), z: lerp(a.v.z, lv.z, k), yaw: lerpAngle(a.v.yaw, lv.yaw, k), pitch: lerp(a.v.pitch, lv.pitch, k), v: lv };
  }
  private renderTime() { return performance.now() / 1000 + (this.offset ?? 0) - 0.1; }

  private updateRemote(dt: number, time: number, s: Snap) {
    const rt = this.renderTime(); const present = new Set(s.others.map((o) => o.id));
    const spec = this.spectateTarget(s);
    for (const [id, e] of this.avatars) if (!present.has(id) || spec === id) e.av.root.visible = false;
    for (const o of s.others) {
      const r = this.roster.get(o.id); if (!r) continue;
      let e = this.avatars.get(o.id);
      if (!e) { const av = createAvatar(r.role === 'hunter' ? (r.hk ?? 'warden') : 'survivor', r.slot); this.scene.add(av.root); e = { av, kind: r.role, stepAcc: 0, lx: o.x, lz: o.z, lastSeen: time }; this.avatars.set(o.id, e); }
      const p = this.sampleBuf(o.id, rt); if (!p) continue;
      const moved = Math.hypot(p.x - e.lx, p.z - e.lz); e.lx = p.x; e.lz = p.z;
      if (moved < 3) {
        e.stepAcc += moved;
        if (e.stepAcc > 2.0 && p.v.spd > 0.5 && !p.v.stealth) { e.stepAcc = 0; this.audio.play(r.role === 'hunter' ? 'hstep' : 'step', { x: p.x, y: p.y + 0.2, z: p.z }, { surface: surfaceAtPos(p.v.level, p.x, p.z) }); }
      }
      e.av.root.position.set(p.x, p.y, p.z); e.av.root.rotation.y = p.yaw;
      e.av.head.rotation.y = 0;
      e.av.update(dt, { speed: p.v.spd, stealth: p.v.stealth, anim: p.v.anim, frozen: p.v.frozen, blind: p.v.blind, buff: p.v.buff, hide: p.v.hide, alive: p.v.st === 'alive', time, slow: p.v.slow });
      e.av.root.visible = spec !== o.id && !(p.v.hide === 2);
      // hiding spot doors swing open while somebody enters/leaves
      if (p.v.hide === 1) for (const h of this.world.hides.values()) if (h.level === p.v.level && Math.hypot(h.x - p.x, h.z - p.z) < 2.4) h.target = 1;
    }
    for (const h of this.world.hides.values()) { const mine = s.you.hide === 1 && h.level === s.you.level && Math.hypot(h.x - this.me.x, h.z - this.me.z) < 2.4; const other = s.others.some((o) => o.hide === 1 && o.level === h.level && Math.hypot(h.x - o.x, h.z - o.z) < 2.4); if (!mine && !other) h.target = 0; else h.target = 1; }
    // continuous hunter audio from the nearest visible hunter
    let hp: { x: number; y: number; z: number } | null = null, hk: 'warden' | 'raven' | null = null, bd = 1e9;
    if (this.role === 'survivor') for (const o of s.others) { const r = this.roster.get(o.id); if (r?.role !== 'hunter') continue; const d = Math.hypot(o.x - this.me.x, o.z - this.me.z); if (d < bd) { bd = d; hp = { x: o.x, y: o.y + 1.5, z: o.z }; hk = r.hk ?? 'warden'; } }
    this.audio.updateHunter(hp, hk, this.role === 'survivor' ? s.you.danger : 0, false);
    this.audio.setDanger(this.role === 'survivor' && s.you.st === 'alive' ? s.you.danger : 0);
    if (s.you.landmark && time - this.cueT > 1.6) { this.cueT = time; const a = Math.atan2(s.you.landmark.x - this.me.x, -(s.you.landmark.z - this.me.z)); void a; const dx = s.you.landmark.x - this.me.x, dz = s.you.landmark.z - this.me.z, l = Math.hypot(dx, dz) || 1; this.audio.play('cue', { x: this.me.x + (dx / l) * 12, y: this.me.y + 1.5, z: this.me.z + (dz / l) * 12 }, { vol: 0.7 }); }
  }

  private spectateTarget(s: Snap): string | null {
    if (s.you.st === 'alive') return null;
    const mates = s.others.filter((o) => this.roster.get(o.id)?.role === this.role);
    if (!mates.length) return null;
    return mates[this.specIdx % mates.length].id;
  }

  private surfaceY(level: number, x: number, z: number) { return level === 1 ? groundY(x, z) : LEVEL_Y[level]; }

  private updateObjects(dt: number, time: number, s: Snap) {
    // doors
    for (const d of s.doors) { const o = this.world.doors.get(d.id); if (o) o.target = d.o ? 1 : 0; }
    this.world.chain.visible = !s.front.cut; this.world.lock.visible = !s.front.unlocked;
    // car
    const car = this.world.car;
    if (this.carT > 0) { this.carT += dt; const sp = Math.min(14, this.carT * 6); car.position.z += sp * dt; car.rotation.z = 0; if (this.carT > 6) { car.visible = false; } }
    else if (s.car.started) { car.position.x = CAR_POS.x + (Math.random() - 0.5) * 0.015; car.position.y = groundY(CAR_POS.x, CAR_POS.z) + Math.random() * 0.01; }
    // items
    const seen = new Set<number>();
    for (const it of s.items) {
      seen.add(it.id); let g = this.items.get(it.id);
      if (!g) { g = makeItemMesh(it.kind); this.scene.add(g); this.items.set(it.id, g); }
      g.position.set(it.x, this.surfaceY(it.level, it.x, it.z) + 0.15 + Math.sin(time * 2 + it.id) * 0.04, it.z); g.rotation.y = time * 0.8 + it.id;
    }
    for (const [id, g] of this.items) if (!seen.has(id)) { this.scene.remove(g); this.items.delete(id); }
    const tseen = new Set<number>();
    for (const tr of s.traps) {
      tseen.add(tr.id); let g = this.traps.get(tr.id);
      if (!g) { g = makeTrapMesh(); this.scene.add(g); this.traps.set(tr.id, g); this.audio.play('trapSet', { x: tr.x, y: 0.2, z: tr.z }, { vol: 0.6 }); }
      g.position.set(tr.x, this.surfaceY(tr.level, tr.x, tr.z) + 0.02, tr.z);
    }
    for (const [id, g] of this.traps) if (!tseen.has(id)) { this.scene.remove(g); this.traps.delete(id); this.audio.play('trap', { x: g.position.x, y: g.position.y, z: g.position.z }, { vol: 0.7 }); }
    // pings
    const nowS = performance.now() / 1000;
    this.pings = this.pings.filter((p) => { if (p.until < nowS) { this.scene.remove(p.sprite); (p.sprite.material as THREE.SpriteMaterial).map?.dispose(); p.sprite.material.dispose(); return false; } p.sprite.material.opacity = Math.min(1, (p.until - nowS) / 1.2); return true; });
    // trap placement preview for hunters
    const y = s.you; const pv = this.preview;
    if (this.role === 'hunter' && y.st === 'alive' && s.phase === 'running' && y.trapCd <= 0 && y.trapsActive < 3 && y.freezeLeft <= 0) {
      const x = this.me.x - Math.sin(this.input.yaw) * 1.4, z = this.me.z - Math.cos(this.input.yaw) * 1.4;
      pv.visible = true; pv.position.set(x, this.surfaceY(this.me.level, x, z) + 0.03, z);
      const ok = circleFree(x, z, 0.35, this.me.level, this.isOpen) && !this.clientTrapForbidden(x, z, this.me.level);
      this.trapGhostMat.color.set(ok ? '#46ff8a' : '#ff4a4a');
    } else pv.visible = false;
    // first-person arms
    const key = `${this.role}:${this.roster.get(this.net.pid)?.hk ?? ''}:${this.roster.get(this.net.pid)?.slot ?? 0}`;
    if (key !== this.fpKey && this.roster.get(this.net.pid)) {
      if (this.fp) this.camera.remove(this.fp.group);
      const r = this.roster.get(this.net.pid)!; this.fp = new FpArms(r.role === 'hunter', r.role === 'hunter' ? (r.hk ?? 'warden') : 'survivor', r.slot); this.camera.add(this.fp.group); this.fpKey = key;
    }
    if (this.fp) this.fp.group.visible = y.st === 'alive' && y.hide === 0 && s.phase !== 'ended';
  }
  private clientTrapForbidden(x: number, z: number, level: number) {
    const near = (px: number, pz: number, pl: number, r: number) => pl === level && Math.hypot(px - x, pz - z) < r;
    for (const sp of SURVIVOR_SPAWNS) if (near(sp.x, sp.z, sp.level, 2.5)) return true;
    for (const h of HUNTER_SPAWNS) if (near(h.x, h.z, h.level, 3)) return true;
    for (const p of getMap().passages) if (near(p.a.x, p.a.z, p.a.level, 2.6) || near(p.b.x, p.b.z, p.b.level, 2.6)) return true;
    return near(EXITS.front.x, EXITS.front.z, 1, 3.5) || near(CAR_POS.x, CAR_POS.z, 1, 3.5);
  }

  private updateCamera(dt: number, time: number) {
    const s = this.snap; const cam = this.camera; const rm = this.settings.reduceMotion;
    let x = this.me.x, y = this.me.y, z = this.me.z, yaw = this.input.yaw, pitch = this.input.pitch, eye = this.role === 'hunter' ? HUNTER_EYE : SURVIVOR_EYE;
    if (s) {
      const spec = this.spectateTarget(s);
      if (spec) { const p = this.sampleBuf(spec, this.renderTime()); if (p) { x = p.x; y = p.y; z = p.z; yaw = p.yaw; pitch = p.pitch; eye = this.roster.get(spec)?.role === 'hunter' ? HUNTER_EYE : SURVIVOR_EYE - 0.1; } }
      else {
        x += this.errX; z += this.errZ;
        if (s.you.hide === 2) { /* inside furniture: slightly lowered */ eye = 1.2; }
      }
      const target = this.input.keys.has('Shift') || this.input.stealthToggle ? 1 : 0; this.crouchK += (target - this.crouchK) * (1 - Math.exp(-dt * 8));
      const spd = Math.hypot(this.input.touchMove.x, this.input.touchMove.z) + (this.input.keys.has('w') || this.input.keys.has('s') || this.input.keys.has('a') || this.input.keys.has('d') ? 1 : 0);
      const bobY = rm || spec ? 0 : Math.sin(this.bob) * 0.035 * Math.min(1, spd);
      cam.position.set(x + (rm ? 0 : Math.cos(this.bob * 0.5) * 0.015 * Math.min(1, spd)), y + eye - this.crouchK * 0.3 + bobY, z);
      this.shake = Math.max(0, this.shake - dt * 2.2);
      const sh = rm ? 0 : this.shake * 0.05;
      cam.rotation.order = 'YXZ'; cam.rotation.set(pitch + (Math.random() - 0.5) * sh, yaw + (Math.random() - 0.5) * sh, 0);
    }
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, yaw);
    void time;
  }

  private updateFx(dt: number, time: number) {
    void time;
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.life -= dt; const k = 1 - f.life / f.max;
      if (f.kind === 'ring') { f.obj.scale.setScalar(1 + k * 5); f.obj.lookAt(this.camera.position); ((f.obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k); }
      else if (f.vel) { f.vel.y -= 9 * dt; f.obj.position.addScaledVector(f.vel, dt); ((f.obj as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k; }
      if (f.life <= 0) { this.scene.remove(f.obj); this.fx.splice(i, 1); }
    }
  }

  // ------------------------------------------------------------------ HUD
  emitHud() {
    const s = this.snap; const r = this.roster.get(this.net.pid);
    if (this.caption && performance.now() > this.captionUntil) this.caption = null;
    const spec = s ? this.spectateTarget(s) : null;
    this.onHud({
      ready: !!s, snap: s, role: r?.role ?? 'survivor', hk: r?.hk, slot: r?.slot ?? 0, locked: this.input.locked || this.input.touchMode,
      oob: Math.max(Math.abs(this.me.x), Math.abs(this.me.z)) > BOUND_WARN, specName: spec ? this.roster.get(spec)?.name ?? null : null,
      pos: { x: this.me.x, z: this.me.z, level: this.me.level, yaw: this.input.yaw }, pingOpen: this.input.pingOpen, pingSel: this.pingSel, caption: this.caption,
      fps: Math.round(this.fpsAcc.fps), calls: this.renderer.info.render.calls, prompt: s?.you.prompt ?? null, dead: !!s && s.you.st !== 'alive', touch: this.input.touchMode, ping: this.input.pingOpen,
    });
  }
}
export type { SelfView, NoiseView, TrapView };
