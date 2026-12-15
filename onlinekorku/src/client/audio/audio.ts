'use client';
// Web Audio engine. All sounds are synthesized procedurally (no audio files needed). To use licensed samples,
// see README "Replacing assets": register a buffer with AudioManager.registerSample(kind, url) before play().
// Never requests the microphone.
import type { Settings } from '../game/settings';

export interface SoundPos { x: number; y: number; z: number }
export interface PlayOpts { occluded?: boolean; surface?: string; vol?: number; loud?: number }

export class AudioManager {
  ctx: AudioContext | null = null;
  master!: GainNode; musicG!: GainNode; sfxG!: GainNode; ambG!: GainNode;
  noiseBuf!: AudioBuffer;
  samples = new Map<string, AudioBuffer>();
  onCaption: ((key: string) => void) | null = null;
  private listener = { x: 0, y: 0, z: 0, yaw: 0 };
  private heartTimer = 0; private heartLevel = 0;
  private ambTimer = 0; private musicTimer = 0;
  private hunterBreath: { gain: GainNode; pan: PannerNode } | null = null;
  private hum: { osc: OscillatorNode; osc2: OscillatorNode; gain: GainNode } | null = null;
  private clickTimer = 0;
  private settings: Settings | null = null;

  async init(s: Settings) {
    this.settings = s;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      const c = this.ctx;
      this.master = c.createGain(); this.master.connect(c.destination);
      this.musicG = c.createGain(); this.musicG.connect(this.master);
      this.sfxG = c.createGain(); this.sfxG.connect(this.master);
      this.ambG = c.createGain(); this.ambG.connect(this.master);
      this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.startAmbience(); this.startMusic(); this.startHunterLoops();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.apply(s);
  }
  apply(s: Settings) {
    this.settings = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.master, t, 0.05);
    this.musicG.gain.setTargetAtTime(s.music * 0.5, t, 0.05);
    this.sfxG.gain.setTargetAtTime(s.sfx, t, 0.05);
    this.ambG.gain.setTargetAtTime(s.ambience * 0.8, t, 0.05);
  }
  /** Hook for licensed audio files: decoded samples replace the procedural fallback for that kind. */
  async registerSample(kind: string, url: string) {
    if (!this.ctx) return;
    try { const r = await fetch(url); if (!r.ok) return; this.samples.set(kind, await this.ctx.decodeAudioData(await r.arrayBuffer())); } catch { /* keep fallback */ }
  }
  setListener(x: number, y: number, z: number, yaw: number) {
    this.listener = { x, y, z, yaw };
    const c = this.ctx; if (!c) return;
    const L = c.listener;
    if (L.positionX) {
      L.positionX.value = x; L.positionY.value = y; L.positionZ.value = z;
      L.forwardX.value = -Math.sin(yaw); L.forwardY.value = 0; L.forwardZ.value = -Math.cos(yaw);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    }
  }
  stop() {
    clearInterval(this.heartTimer); clearInterval(this.ambTimer); clearInterval(this.musicTimer); clearInterval(this.clickTimer);
    this.ctx?.close().catch(() => {}); this.ctx = null; this.hunterBreath = null; this.hum = null;
  }

  // ---------------------------------------------------------------- primitives
  private route(pos?: SoundPos, occluded?: boolean): AudioNode {
    const c = this.ctx!;
    if (!pos) return this.sfxG;
    const p = c.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 3; p.maxDistance = 90; p.rolloffFactor = 1.5;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    let tail: AudioNode = p;
    if (occluded) {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 0.5;
      lp.connect(p); p.connect(this.sfxG); tail = lp;
      return tail;
    }
    p.connect(this.sfxG);
    return tail;
  }
  private tone(dest: AudioNode, f0: number, dur: number, type: OscillatorType, vol: number, f1?: number, delay = 0) {
    const c = this.ctx!; const t = c.currentTime + delay;
    const o = c.createOscillator(); const g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }
  private noise(dest: AudioNode, dur: number, type: BiquadFilterType, f: number, q: number, vol: number, delay = 0, f1?: number) {
    const c = this.ctx!; const t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); if (f1) fl.frequency.exponentialRampToValueAtTime(f1, t + dur); fl.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.01, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(dest); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  // ---------------------------------------------------------------- one-shots
  play(kind: string, pos?: SoundPos, o: PlayOpts = {}) {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const sample = this.samples.get(kind);
    const d = this.route(pos, o.occluded);
    const v = (o.vol ?? 1);
    if (sample) { const s = c.createBufferSource(); s.buffer = sample; const g = c.createGain(); g.gain.value = v; s.connect(g); g.connect(d); s.start(); return; }
    if (pos && this.settings?.captions) {
      const dist = Math.hypot(pos.x - this.listener.x, pos.z - this.listener.z);
      if (dist < 28 && this.onCaption) this.onCaption(kind);
    }
    switch (kind) {
      case 'step': case 'hstep': this.step(d, o.surface ?? 'wood', kind === 'hstep', v); break;
      case 'door': this.noise(d, 0.5, 'bandpass', 260, 4, 0.5 * v); this.tone(d, 110, 0.5, 'sawtooth', 0.14 * v, 190); this.tone(d, 70, 0.18, 'sine', 0.4 * v, 40, 0.42); break;
      case 'glass': for (let i = 0; i < 6; i++) this.noise(d, 0.12, 'highpass', 3500 + Math.random() * 2500, 1, 0.45 * v, i * 0.04); this.tone(d, 3200, 0.5, 'sine', 0.12 * v, 2600); break;
      case 'trap': case 'trapSet': this.tone(d, 900, 0.12, 'square', 0.25 * v, 300); this.noise(d, 0.2, 'bandpass', 2500, 2, 0.6 * v); this.tone(d, 140, 0.3, 'triangle', 0.35 * v, 60, 0.05); break;
      case 'disarm': this.tone(d, 600, 0.08, 'square', 0.18 * v); this.tone(d, 420, 0.1, 'square', 0.18 * v, undefined, 0.12); break;
      case 'pickup': this.tone(d, 660, 0.12, 'sine', 0.22 * v); this.tone(d, 990, 0.2, 'sine', 0.2 * v, undefined, 0.09); break;
      case 'drop': this.tone(d, 150, 0.15, 'sine', 0.4 * v, 70); this.noise(d, 0.1, 'lowpass', 600, 1, 0.3 * v); break;
      case 'cut': this.noise(d, 0.5, 'bandpass', 1800, 3, 0.5 * v); for (let i = 0; i < 5; i++) this.tone(d, 1400 + i * 120, 0.05, 'square', 0.2 * v, undefined, i * 0.08); break;
      case 'unlock': this.tone(d, 420, 0.1, 'square', 0.3 * v); this.tone(d, 300, 0.25, 'square', 0.3 * v, undefined, 0.15); this.noise(d, 0.08, 'highpass', 3000, 1, 0.3 * v, 0.14); break;
      case 'fuel': this.noise(d, 1.2, 'bandpass', 700, 1.2, 0.35 * v); this.tone(d, 180, 1.2, 'sine', 0.08 * v, 240); break;
      case 'car': this.tone(d, 40, 3.2, 'sawtooth', 0.5 * v, 90); this.tone(d, 80, 3.2, 'sawtooth', 0.25 * v, 160); this.noise(d, 3.2, 'lowpass', 400, 1, 0.4 * v, 0, 900); break;
      case 'chute0': this.noise(d, 0.9, 'bandpass', 500, 1, 0.3 * v, 0, 120); break;
      case 'chute': this.tone(d, 100, 0.4, 'sine', 0.8 * v, 40); this.noise(d, 0.5, 'lowpass', 500, 1, 0.8 * v); break;
      case 'bonus': this.tone(d, 500, 0.4, 'sine', 0.25 * v, 1200); this.noise(d, 0.3, 'highpass', 4000, 1, 0.3 * v); break;
      case 'freeze': this.tone(d, 2400, 0.8, 'sine', 0.2 * v, 600); this.noise(d, 0.6, 'highpass', 5000, 1, 0.4 * v); break;
      case 'flash': this.tone(d, 3000, 0.25, 'sine', 0.3 * v, 5000); this.noise(d, 0.6, 'highpass', 2500, 1, 0.5 * v); break;
      case 'growl': this.growl(d, 1.0 * v); break;
      case 'hit': this.tone(d, 120, 0.25, 'sine', 0.9 * v, 40); this.noise(d, 0.2, 'lowpass', 1200, 1, 0.9 * v); break;
      case 'unlockdone': this.tone(d, 880, 0.3, 'sine', 0.2 * v); break;
      case 'respawn': this.tone(d, 400, 0.6, 'sine', 0.18 * v, 900); break;
      case 'cue': this.tone(d, 440, 0.6, 'sine', 0.1 * v); this.tone(d, 660, 0.9, 'sine', 0.08 * v, undefined, 0.2); break;
      default: break;
    }
  }
  private step(d: AudioNode, surface: string, heavy: boolean, v: number) {
    const k = heavy ? 1.8 : 1;
    switch (surface) {
      case 'wood': this.noise(d, 0.12, 'bandpass', 240, 1.2, 0.55 * v * k); if (Math.random() < 0.25) this.tone(d, 140 + Math.random() * 60, 0.25, 'sawtooth', 0.05 * v, 100); break;
      case 'carpet': this.noise(d, 0.1, 'lowpass', 320, 0.7, 0.35 * v * k); break;
      case 'tile': this.noise(d, 0.05, 'highpass', 2200, 1.2, 0.5 * v * k); this.noise(d, 0.12, 'bandpass', 600, 2, 0.25 * v * k); break;
      case 'concrete': this.noise(d, 0.09, 'bandpass', 600, 1, 0.5 * v * k); break;
      case 'metal': this.noise(d, 0.07, 'bandpass', 1200, 3, 0.4 * v * k); this.tone(d, 780, 0.2, 'sine', 0.1 * v * k, 700); break;
      case 'glass': for (let i = 0; i < 4; i++) this.noise(d, 0.06, 'highpass', 4000, 1, 0.5 * v, i * 0.03); break;
      case 'gravel': for (let i = 0; i < 4; i++) this.noise(d, 0.05, 'bandpass', 1800 + Math.random() * 800, 1, 0.3 * v * k, i * 0.035); break;
      case 'soil': this.noise(d, 0.15, 'lowpass', 220, 1, 0.5 * v * k); break;
      case 'water': this.noise(d, 0.25, 'bandpass', 900, 0.8, 0.45 * v * k, 0, 400); break;
      default: this.noise(d, 0.12, 'bandpass', 1500, 0.8, 0.22 * v * k); break; // grass
    }
    if (heavy) this.tone(d, 70, 0.2, 'sine', 0.3 * v, 45);
  }
  private growl(d: AudioNode, v: number) {
    const c = this.ctx!; const t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(70, t); o.frequency.linearRampToValueAtTime(38, t + 1.8);
    const lfo = c.createOscillator(); lfo.frequency.value = 24; const lg = c.createGain(); lg.gain.value = 10; lfo.connect(lg); lg.connect(o.frequency);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6 * v, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    o.connect(f); f.connect(g); g.connect(d); o.start(t); lfo.start(t); o.stop(t + 2); lfo.stop(t + 2);
    this.noise(d, 1.6, 'bandpass', 300, 2, 0.35 * v);
  }

  // ---------------------------------------------------------------- loops
  private startAmbience() {
    const c = this.ctx!;
    const mk = (type: BiquadFilterType, f: number, q: number, gain: number, lfoRate: number, lfoDepth: number) => {
      const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = c.createGain(); g.gain.value = gain;
      const lfo = c.createOscillator(); lfo.frequency.value = lfoRate; const lg = c.createGain(); lg.gain.value = lfoDepth; lfo.connect(lg); lg.connect(g.gain);
      s.connect(fl); fl.connect(g); g.connect(this.ambG); s.start(); lfo.start();
    };
    mk('bandpass', 420, 0.6, 0.12, 0.08, 0.06); // wind
    mk('highpass', 3200, 0.5, 0.025, 0.15, 0.015); // leaves
    this.ambTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running' || Math.random() < 0.55) return;
      const base = 2200 + Math.random() * 1800; const n = 2 + Math.floor(Math.random() * 3);
      const p = c.createPanner(); p.panningModel = 'HRTF';
      const a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 25;
      p.positionX.value = this.listener.x + Math.cos(a) * r; p.positionY.value = this.listener.y + 8; p.positionZ.value = this.listener.z + Math.sin(a) * r;
      p.connect(this.ambG);
      for (let i = 0; i < n; i++) this.tone(p, base, 0.12, 'sine', 0.08, base * (1.2 + Math.random() * 0.4), i * 0.15);
    }, 2500) as unknown as number;
  }
  private startMusic() {
    const c = this.ctx!;
    const chords = [[261.6, 329.6, 392, 493.9], [220, 261.6, 329.6, 392], [174.6, 220, 261.6, 329.6], [196, 246.9, 293.7, 392]];
    let i = 0;
    const play = () => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ch = chords[i++ % chords.length];
      for (const f of ch) this.tone(this.musicG, f / 2, 7.5, 'sine', 0.05, undefined, Math.random() * 0.4);
    };
    play(); this.musicTimer = window.setInterval(play, 8000) as unknown as number; void c;
  }
  private startHunterLoops() {
    const c = this.ctx!;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const fl = c.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 520; fl.Q.value = 1.6;
    const g = c.createGain(); g.gain.value = 0;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.28; const lg = c.createGain(); lg.gain.value = 0.5; lfo.connect(lg);
    const mod = c.createGain(); mod.gain.value = 0.5; lg.connect(mod.gain);
    const pan = c.createPanner(); pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 2; pan.rolloffFactor = 1.6;
    s.connect(fl); fl.connect(mod); mod.connect(g); g.connect(pan); pan.connect(this.sfxG); s.start(); lfo.start();
    this.hunterBreath = { gain: g, pan };
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 55; const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 82.5;
    const hg = c.createGain(); hg.gain.value = 0; o.connect(hg); o2.connect(hg); hg.connect(this.sfxG); o.start(); o2.start();
    this.hum = { osc: o, osc2: o2, gain: hg };
  }
  /** Updates the continuous hunter sounds. `pos` = visible hunter position (null when unseen). */
  updateHunter(pos: SoundPos | null, kind: 'warden' | 'raven' | null, danger: number, occluded: boolean) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime;
    if (this.hum) {
      const target = [0, 0.05, 0.1, 0.18][danger] ?? 0;
      this.hum.gain.gain.setTargetAtTime(target, t, 0.4);
      this.hum.osc.frequency.setTargetAtTime(55 + danger * 6, t, 0.5);
    }
    if (this.hunterBreath) {
      if (pos) { this.hunterBreath.pan.positionX.setTargetAtTime(pos.x, t, 0.05); this.hunterBreath.pan.positionY.setTargetAtTime(pos.y, t, 0.05); this.hunterBreath.pan.positionZ.setTargetAtTime(pos.z, t, 0.05); }
      this.hunterBreath.gain.gain.setTargetAtTime(pos ? (occluded ? 0.12 : 0.5) : 0, t, 0.3);
    }
    if (pos && kind === 'raven' && Math.random() < 0.06) this.play('step', pos, { surface: 'glass', vol: 0.5, occluded });
  }
  /** Heartbeat that accelerates with the coarse danger level. */
  setDanger(level: number) {
    if (level === this.heartLevel) return;
    this.heartLevel = level; clearInterval(this.heartTimer);
    if (level <= 0 || !this.ctx) return;
    const bpm = [0, 72, 105, 150][level];
    const beat = () => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const d = this.sfxG;
      this.tone(d, 62, 0.14, 'sine', 0.7, 38); this.tone(d, 55, 0.16, 'sine', 0.5, 34, 0.14);
      if (this.settings?.captions && this.onCaption) this.onCaption('heart');
    };
    beat();
    this.heartTimer = window.setInterval(beat, 60000 / bpm) as unknown as number;
  }
  playUi() { /* ui click */ if (this.ctx?.state === 'running') this.tone(this.sfxG, 700, 0.05, 'square', 0.08); }
}

let am: AudioManager | null = null;
export function getAudio(): AudioManager { if (!am) am = new AudioManager(); return am; }
