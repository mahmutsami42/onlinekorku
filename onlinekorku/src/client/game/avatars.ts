'use client';
// Procedural avatars. This module is separate from game logic: replace buildSurvivor/buildWarden/buildRaven with a
// GLB loader (see README) and keep the AvatarState -> pose interface. Animation channels are smoothed (no snapping).
import * as THREE from 'three';
import { SLOT_COLORS } from '../../shared/constants';

export interface AvatarState {
  speed: number; stealth: boolean; anim: string; frozen: boolean; blind: boolean; buff: number; hide: number; alive: boolean; time: number; slow: boolean;
}
export type AvatarKind = 'survivor' | 'warden' | 'raven';

interface Limb { shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group }
interface Leg { hip: THREE.Group; knee: THREE.Group }
interface Spec {
  hipY: number; thigh: number; shin: number; legR: number; arm1: number; arm2: number; armR: number; torsoH: number; shoulderW: number; hipW: number;
  hunch: number; armSwing: number; runSpeed: number; stride: number;
}
const ONE_SHOT: Record<string, number> = { attack: 0.55, trap: 0.9, door: 0.6, pickup: 0.6, use: 0.6, stunned: 1.0, hide: 1.0, crawl: 1.0, respawn: 1.0 };

export class Avatar {
  root = new THREE.Group();
  hips = new THREE.Group(); torso = new THREE.Group(); head = new THREE.Group();
  armL!: Limb; armR!: Limb; legL!: Leg; legR!: Leg;
  mats: { m: THREE.MeshStandardMaterial; base: number; emis: THREE.Color }[] = [];
  extras: THREE.Object3D[] = [];
  ice = new THREE.Group();
  bubble: THREE.Mesh;
  height = 1.75;
  private phase = 0; private ch = { amp: 0, crouch: 0, attack: 0, stun: 0, blind: 0, use: 0, trap: 0, pick: 0, frozen: 0, hide: 0, run: 0 };
  private anim = ''; private animStart = 0; private alpha = 1; private fade = 1; private prevAlive = true;
  feathers: THREE.Object3D[] = [];
  constructor(public kind: AvatarKind, private spec: Spec) {
    this.bubble = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uA: { value: 0 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec3 vN; varying vec3 vV; uniform float uT; uniform float uA; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.2); float s = 0.6 + 0.4 * sin(uT * 3.0 + vN.y * 8.0); gl_FragColor = vec4(vec3(0.35, 0.8, 1.0) * f * s, f * 0.7 * uA); }',
    }));
    this.bubble.visible = false; this.root.add(this.bubble);
  }
  mat(color: string, rough = 0.8, metal = 0, emissive?: string) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    this.mats.push({ m, base: 1, emis: new THREE.Color(emissive ?? '#000000') }); if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = 0.6; }
    return m;
  }

  update(dt: number, st: AvatarState) {
    const s = this.spec, c = this.ch, k = (r: number) => 1 - Math.exp(-dt * r);
    // one-shot animation tracking
    if (st.anim !== this.anim) { this.anim = st.anim; this.animStart = st.time; }
    const prog = st.anim && ONE_SHOT[st.anim] ? Math.min(1, (st.time - this.animStart) / ONE_SHOT[st.anim]) : 0;
    const is = (n: string) => (st.anim === n ? 1 : 0);
    const moving = !st.frozen && st.alive && st.hide === 0 ? st.speed : 0;
    c.amp += (Math.min(1, moving / s.runSpeed) - c.amp) * k(8);
    c.run += ((moving > s.runSpeed * 0.8 ? 1 : 0) - c.run) * k(6);
    c.crouch += ((st.stealth && !st.frozen ? 1 : 0) + is('trap') * (prog < 0.8 ? 1 : 0) + is('pickup') * 0.4 - c.crouch) * k(7);
    c.attack += (is('attack') - c.attack) * k(is('attack') ? 18 : 8);
    c.stun += (is('stunned') - c.stun) * k(10);
    c.blind += ((st.blind ? 1 : 0) - c.blind) * k(12);
    c.use += (is('use') + is('door') - c.use) * k(12);
    c.frozen += ((st.frozen ? 1 : 0) - c.frozen) * k(14);
    c.hide += (is('hide') + is('crawl') - c.hide) * k(10);
    if (!st.frozen) this.phase += dt * (moving * s.stride) * (st.stealth ? 0.8 : 1);
    const ph = this.phase, amp = c.amp, sw = Math.sin(ph);
    const breath = Math.sin(st.time * 1.7) * 0.015;
    // legs
    const lean = amp * 0.09 + c.run * 0.18 + c.crouch * 0.28 + s.hunch + c.stun * 0.2 + c.use * 0.1;
    this.hips.position.y = s.hipY - c.crouch * 0.18 - Math.abs(Math.cos(ph)) * 0.05 * amp + breath;
    this.torso.rotation.x = -lean; this.torso.rotation.y = c.attack * -0.5 * (prog < 0.5 ? 1 : 1) + Math.sin(ph) * 0.08 * amp * s.armSwing;
    this.legL.hip.rotation.x = sw * 0.75 * amp - c.crouch * 0.4; this.legR.hip.rotation.x = -sw * 0.75 * amp - c.crouch * 0.4;
    this.legL.knee.rotation.x = Math.max(0, -Math.cos(ph)) * 0.9 * amp + c.crouch * 0.8; this.legR.knee.rotation.x = Math.max(0, Math.cos(ph)) * 0.9 * amp + c.crouch * 0.8;
    // arms: swing + overlays
    const swing = sw * 0.6 * amp * s.armSwing;
    const raise = c.blind * -1.9 + c.use * -1.1;
    const atk = Math.sin(Math.min(1, prog * 1.6) * Math.PI);
    this.armL.shoulder.rotation.x = -swing + raise - c.hide * 0.8 + breath * 4;
    this.armR.shoulder.rotation.x = swing + raise * 0.9 - c.attack * (prog < 0.35 ? -2.4 * (prog / 0.35) : -2.4 + 3.3 * Math.min(1, (prog - 0.35) / 0.3)) - atk * 0.4 * 0 - c.hide * 0.8;
    this.armL.shoulder.rotation.z = 0.12 + c.blind * -0.2; this.armR.shoulder.rotation.z = -0.12 + c.blind * 0.2 - c.attack * 0.25;
    this.armL.elbow.rotation.x = -0.25 - amp * 0.4 - c.blind * 1.2 - c.use * 0.5; this.armR.elbow.rotation.x = -0.25 - amp * 0.4 - c.blind * 1.2 - c.use * 0.5 - c.attack * 0.3;
    this.head.rotation.x = c.stun * 0.55 + c.blind * 0.35 + Math.sin(st.time * 5) * 0.06 * c.stun; this.head.rotation.z = Math.sin(st.time * 3.2) * 0.12 * c.stun;
    for (let i = 0; i < this.feathers.length; i++) { const f = this.feathers[i]; f.rotation.x = (f.userData.rx as number) + Math.sin(st.time * 2 + i) * 0.04 + amp * 0.35 * (f.userData.row as number) * 0.5 + c.run * 0.2; }
    // frozen: ice tint + shell
    this.ice.visible = c.frozen > 0.05; this.ice.scale.setScalar(1 + (1 - c.frozen) * 0.15);
    // alpha: spawn buff = 40% opacity with a shimmering bubble, fading out over the last second; respawn fade-in
    if (st.alive && !this.prevAlive) this.fade = 0;
    this.prevAlive = st.alive; this.fade = Math.min(1, this.fade + dt * 1.2);
    const buffA = st.buff > 0 ? (st.buff < 1 ? 0.4 + 0.6 * (1 - st.buff) : 0.4) : 1;
    this.alpha += (buffA * this.fade - this.alpha) * k(14);
    const transparent = this.alpha < 0.995;
    for (const m of this.mats) {
      m.m.transparent = transparent; m.m.opacity = this.alpha * m.base; m.m.depthWrite = true;
      m.m.emissive.copy(m.emis).lerp(new THREE.Color('#6fd0ff'), c.frozen * 0.6); m.m.emissiveIntensity = m.emis.getHex() ? 0.6 : c.frozen * 0.7;
    }
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== this.bubble && !o.userData.ice) (o as THREE.Mesh).castShadow = !transparent; });
    this.bubble.visible = st.buff > 0; this.bubble.position.y = this.height * 0.5; this.bubble.scale.set(0.8, this.height * 0.62, 0.8);
    const bm = this.bubble.material as THREE.ShaderMaterial; bm.uniforms.uT.value = st.time; bm.uniforms.uA.value = st.buff > 0 ? Math.min(1, st.buff) : 0;
    // hiding: avatar slips toward the furniture (visual only)
    this.root.visible = st.hide !== 2 && (st.alive || this.fade < 1);
  }
}

// ---------------------------------------------------------------- builders
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
function limb(len: number, r0: number, r1: number, mat: THREE.Material, castShadow = true) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 8).translate(0, -len / 2, 0), mat); m.castShadow = castShadow; return m;
}
function rig(av: Avatar, s: Spec, mats: { cloth: THREE.Material; legs: THREE.Material; skin: THREE.Material; shoe: THREE.Material; sleeve: THREE.Material }, handBuilder: (g: THREE.Group, side: number) => void) {
  av.root.add(av.hips); av.hips.position.y = s.hipY; av.hips.add(av.torso);
  const mkLeg = (x: number): Leg => {
    const hip = new THREE.Group(); hip.position.set(x, 0, 0); av.hips.add(hip);
    hip.add(limb(s.thigh, s.legR * 1.2, s.legR, mats.legs));
    const knee = new THREE.Group(); knee.position.y = -s.thigh; hip.add(knee); knee.add(limb(s.shin, s.legR, s.legR * 0.8, mats.legs));
    const foot = new THREE.Mesh(new THREE.BoxGeometry(s.legR * 2.2, s.legR * 1.2, s.legR * 4.2).translate(0, -s.shin - s.legR * 0.4, -s.legR * 1.2), mats.shoe); foot.castShadow = true; knee.add(foot);
    return { hip, knee };
  };
  av.legL = mkLeg(-s.hipW); av.legR = mkLeg(s.hipW);
  const mkArm = (side: number): Limb => {
    const shoulder = new THREE.Group(); shoulder.position.set(side * s.shoulderW, s.torsoH, 0); av.torso.add(shoulder);
    shoulder.add(limb(s.arm1, s.armR * 1.15, s.armR, mats.sleeve));
    const elbow = new THREE.Group(); elbow.position.y = -s.arm1; shoulder.add(elbow); elbow.add(limb(s.arm2, s.armR, s.armR * 0.8, mats.sleeve));
    const hand = new THREE.Group(); hand.position.y = -s.arm2; elbow.add(hand); handBuilder(hand, side);
    return { shoulder, elbow, hand };
  };
  av.armL = mkArm(-1); av.armR = mkArm(1);
  av.torso.add(av.head); av.head.position.y = s.torsoH + 0.12;
  // ice shell
  const iceM = new THREE.MeshPhysicalMaterial({ color: '#bfeaff', transparent: true, opacity: 0.45, roughness: 0.1, transmission: 0.2, emissive: '#5ec8ff', emissiveIntensity: 0.3 });
  const shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, av.height - 1.0, 4, 8), iceM); shell.position.y = av.height / 2; shell.userData.ice = true; av.ice.add(shell);
  for (let i = 0; i < 8; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.5, 5), iceM); const a = i * 0.8; c.position.set(Math.cos(a) * 0.45, 0.2 + (i % 4) * (av.height / 4.5), Math.sin(a) * 0.45); c.rotation.set(Math.sin(a) * 1.2, 0, Math.cos(a) * 1.2); c.userData.ice = true; av.ice.add(c); }
  av.ice.visible = false; av.root.add(av.ice);
}

const SKIN = ['#f1c9a5', '#c68642', '#8d5524', '#e0ac69'], HAIR = ['#2b1d12', '#6b3f1d', '#14110f', '#b8862f'], PANTS = ['#3b4f7a', '#3d3d45', '#5b4a3a', '#2f4f4f'];

export function buildSurvivor(slot: number): Avatar {
  const s: Spec = { hipY: 0.9, thigh: 0.45, shin: 0.45, legR: 0.075, arm1: 0.3, arm2: 0.28, armR: 0.05, torsoH: 0.62, shoulderW: 0.24, hipW: 0.1, hunch: 0, armSwing: 1, runSpeed: 4.2, stride: 1.5 };
  const av = new Avatar('survivor', s); av.height = 1.75 - (slot % 2) * 0.06;
  const jacket = SLOT_COLORS[slot % 4], skin = SKIN[slot % 4], hair = HAIR[(slot + 1) % 4];
  const cloth = av.mat(jacket, 0.85), legs = av.mat(PANTS[slot % 4], 0.9), skinM = av.mat(skin, 0.7), shoe = av.mat('#f2f2f2', 0.6), sleeve = av.mat(jacket, 0.85);
  rig(av, s, { cloth, legs, skin: skinM, shoe, sleeve }, (g) => { const h = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6).translate(0, -0.05, 0), skinM); h.castShadow = true; g.add(h); });
  const bodyW = 0.36 + (slot === 2 ? 0.06 : 0) - (slot === 3 ? 0.03 : 0);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 4, 10).scale(bodyW / 0.34, 1, 0.72).translate(0, 0.32, 0), cloth); chest.castShadow = true; av.torso.add(chest);
  const hood = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.05, 6, 12).rotateX(Math.PI / 2.3).translate(0, 0.66, 0.02), cloth); av.torso.add(hood);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.38, 0.16).translate(0, 0.35, 0.2), av.mat(['#2b2b30', '#5a3b22', '#33406a', '#6a2f2f'][slot % 4], 0.9)); pack.castShadow = true; av.torso.add(pack);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.2).translate(0, 0.12, 0), av.mat('#f2f2f2', 0.8)); av.torso.add(stripe);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12).translate(0, 0.07, 0), skinM); head.castShadow = true; av.head.add(head);
  const hairM = av.mat(hair, 0.9);
  const style = slot % 4;
  if (style === 0) av.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55).translate(0, 0.08, 0.01), hairM));
  else if (style === 1) { av.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6).translate(0, 0.08, 0.01), hairM)); av.head.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.3, 0.08).translate(0, -0.05, 0.1), hairM)); }
  else if (style === 2) { av.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).translate(0, 0.1, 0), av.mat('#d94', 0.9))); av.head.add(new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 6, 14).rotateX(Math.PI / 2).translate(0, 0.07, 0), av.mat('#c83', 0.9))); }
  else for (let i = 0; i < 9; i++) { const a = i * 0.7; av.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5).translate(Math.cos(a) * 0.09, 0.15 + (i % 3) * 0.02, Math.sin(a) * 0.09), hairM)); }
  for (const x of [-0.045, 0.045]) av.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 5).translate(x, 0.09, -0.115), av.mat('#111', 0.4)));
  av.head.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.008, 0.01).translate(0, 0.02, -0.12), av.mat('#7a3a3a', 0.6)));
  av.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return av;
}

function burlapTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = '#b79e6c'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 128; i += 3) { g.fillStyle = `rgba(${90 + Math.random() * 40},${70 + Math.random() * 30},40,0.45)`; g.fillRect(i, 0, 1, 128); g.fillRect(0, i, 128, 1); }
  // stitched grin drawn on the texture front (u ~ 0.25 around -z)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

export function buildWarden(): Avatar {
  const s: Spec = { hipY: 1.12, thigh: 0.58, shin: 0.58, legR: 0.06, arm1: 0.78, arm2: 0.85, armR: 0.045, torsoH: 0.98, shoulderW: 0.26, hipW: 0.12, hunch: 0.32, armSwing: 0.4, runSpeed: 4.6, stride: 1.05 };
  const av = new Avatar('warden', s); av.height = 2.2;
  const coat = av.mat('#4a4740', 1), dark = av.mat('#26241f', 1), skin = av.mat('#8e8b7c', 0.9), sleeve = av.mat('#403e37', 1), shoe = av.mat('#1d1b18', 0.9);
  rig(av, s, { cloth: coat, legs: dark, skin, shoe, sleeve }, (g) => { // very long thin fingers
    for (let i = 0; i < 5; i++) {
      const f = new THREE.Group(); f.rotation.z = (i - 2) * 0.22; f.rotation.x = 0.1; g.add(f);
      const a = limb(0.2, 0.012, 0.01, skin); f.add(a); const k = new THREE.Group(); k.position.y = -0.2; k.rotation.x = 0.35; f.add(k); k.add(limb(0.16, 0.01, 0.006, skin));
    }
    g.add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.03).translate(0, 0.0, 0), skin));
  });
  // gaunt torso + tattered long coat
  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.95, 8).translate(0, 0.48, 0), coat); chest.scale.set(1.15, 1, 0.8); av.torso.add(chest);
  const skirtG = new THREE.CylinderGeometry(0.22, 0.46, 1.25, 12, 3, true); skirtG.translate(0, -0.35, 0);
  const sp = skirtG.attributes.position; for (let i = 0; i < sp.count; i++) { if (sp.getY(i) < -0.9) sp.setY(i, sp.getY(i) - Math.abs(Math.sin(i * 12.9898) * 0.35)); }
  skirtG.computeVertexNormals();
  const skirt = new THREE.Mesh(skirtG, new THREE.MeshStandardMaterial({ color: '#3e3b35', roughness: 1, side: THREE.DoubleSide })); av.mats.push({ m: skirt.material as THREE.MeshStandardMaterial, base: 1, emis: new THREE.Color('#000') });
  skirt.position.y = 0.15; av.hips.add(skirt);
  for (let i = 0; i < 6; i++) { const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.5 + Math.random() * 0.3), skirt.material); strip.position.set(Math.cos(i) * 0.33, -0.95, Math.sin(i) * 0.33); strip.rotation.y = -i; av.hips.add(strip); }
  const collar = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.35, 8, 1, true).translate(0, 0.98, 0), new THREE.MeshStandardMaterial({ color: '#3a372f', side: THREE.DoubleSide, roughness: 1 })); av.torso.add(collar);
  // burlap sack head with button eyes and stitched grin
  av.head.position.set(0, s.torsoH + 0.18, -0.12); av.head.rotation.x = 0.25;
  const bm = new THREE.MeshStandardMaterial({ map: burlapTexture(), roughness: 1 }); av.mats.push({ m: bm, base: 1, emis: new THREE.Color('#000') });
  const sack = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 14).scale(1, 1.2, 1).translate(0, 0.14, 0), bm); sack.castShadow = true; av.head.add(sack);
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.18, 7).translate(0, 0.46, 0), bm); top.rotation.z = 0.25; av.head.add(top);
  const rope = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.022, 6, 14).rotateX(Math.PI / 2).translate(0, -0.02, 0), av.mat('#5a4228', 1)); av.head.add(rope);
  const eyeA = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.03, 12).rotateX(Math.PI / 2).translate(-0.075, 0.2, -0.185), av.mat('#111', 0.3));
  const eyeB = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.03, 10).rotateX(Math.PI / 2).translate(0.08, 0.175, -0.19), av.mat('#e8e2cf', 0.3));
  av.head.add(eyeA, eyeB);
  for (const [x, y, r] of [[-0.075, 0.2, 0.052], [0.08, 0.175, 0.034]]) { const cx = new THREE.Mesh(new THREE.BoxGeometry(r * 1.6, 0.008, 0.008).translate(x, y, -0.21), av.mat('#222')); const cy = cx.clone(); cy.rotation.z = Math.PI / 2; av.head.add(cx, cy); }
  const stitch = av.mat('#1a1410', 1);
  for (let i = 0; i < 13; i++) { const t = i / 12; const x = -0.12 + t * 0.24; const y = 0.03 - Math.sin(t * Math.PI) * 0.045 + (t > 0.7 ? 0.015 : 0) + (t < 0.15 ? 0.02 : 0); const seg = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.045, 0.008).translate(x, y, -0.196), stitch); seg.rotation.z = (i % 2 ? 0.3 : -0.3); av.head.add(seg); }
  const line = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.008, 0.008).translate(0, 0.012, -0.198), stitch); line.rotation.z = -0.1; av.head.add(line);
  for (let i = 0; i < 6; i++) { const straw = limb(0.12, 0.004, 0.003, av.mat('#d6bf62', 1)); straw.position.set(rnd(-0.08, 0.08), 0.0 + (i % 2) * 0.08, -0.16); straw.rotation.set(rnd(-0.6, 0.6), 0, rnd(-1, 1)); av.head.add(straw); }
  av.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.userData.ice) (o as THREE.Mesh).castShadow = true; });
  return av;
}

export function buildRaven(): Avatar {
  const s: Spec = { hipY: 1.08, thigh: 0.56, shin: 0.56, legR: 0.045, arm1: 0.62, arm2: 0.7, armR: 0.034, torsoH: 0.9, shoulderW: 0.22, hipW: 0.1, hunch: 0.16, armSwing: 0.5, runSpeed: 4.6, stride: 1.2 };
  const av = new Avatar('raven', s); av.height = 2.1;
  const feather = av.mat('#1c2030', 0.45, 0.25), dark = av.mat('#15161c', 0.8), bone = av.mat('#e6dfcb', 0.7), sleeve = av.mat('#20232f', 0.6, 0.15), shoe = av.mat('#101014', 0.9);
  rig(av, s, { cloth: feather, legs: dark, skin: bone, shoe, sleeve }, (g) => {
    for (let i = 0; i < 4; i++) { const f = new THREE.Group(); f.rotation.z = (i - 1.5) * 0.25; g.add(f); f.add(limb(0.24, 0.01, 0.007, bone)); const k = new THREE.Group(); k.position.y = -0.24; k.rotation.x = 0.5; f.add(k); k.add(limb(0.12, 0.007, 0.004, bone)); }
  });
  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.9, 8).translate(0, 0.45, 0), dark); chest.scale.set(1, 1, 0.8); av.torso.add(chest);
  // feathered cloak: rows of long flat feathers hanging from the shoulders
  const fgeo = new THREE.PlaneGeometry(0.17, 0.75).translate(0, -0.375, 0);
  for (let row = 0; row < 4; row++) for (let i = 0; i < 14 + row * 2; i++) {
    const n = 14 + row * 2; const a = (i / n) * Math.PI * 2; const r = 0.2 + row * 0.07;
    const f = new THREE.Mesh(fgeo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.62 + rnd(-0.03, 0.03), 0.35, 0.1 + rnd(0, 0.07)), roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide }));
    av.mats.push({ m: f.material as THREE.MeshStandardMaterial, base: 1, emis: new THREE.Color('#000') });
    const holder = new THREE.Group(); holder.position.set(Math.cos(a) * r, s.torsoH - 0.05 - row * 0.2, Math.sin(a) * r); holder.rotation.y = -a + Math.PI / 2; holder.userData.rx = 0.12 + row * 0.04; holder.userData.row = row + 1; holder.rotation.x = holder.userData.rx;
    holder.add(f); f.scale.y = 1 + row * 0.25 + rnd(0, 0.2); av.torso.add(holder); av.feathers.push(holder);
  }
  const shoulderCape = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.1, 0.7, 1).translate(0, s.torsoH - 0.02, 0), feather); av.torso.add(shoulderCape);
  // cracked bird-skull mask with hollow eyes
  av.head.position.set(0, s.torsoH + 0.2, -0.08); av.head.rotation.x = 0.15;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 12).scale(0.9, 1.1, 1.1).translate(0, 0.12, 0), bone); av.head.add(skull);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.5, 8).rotateX(-Math.PI / 2).translate(0, 0.06, -0.38), bone); av.head.add(beak);
  const beakLow = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 6).rotateX(-Math.PI / 2).translate(0, 0.0, -0.3), av.mat('#cfc7b0', 0.8)); av.head.add(beakLow);
  for (const x of [-0.075, 0.075]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8).translate(x, 0.15, -0.13), av.mat('#050507', 0.2)); av.head.add(eye); const rim = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.01, 6, 12).translate(x, 0.15, -0.155), av.mat('#bdb59f', 0.8)); av.head.add(rim); }
  for (const [x, y, rot] of [[0.03, 0.26, 0.6], [-0.05, 0.22, -0.4], [0.0, 0.1, 1.2]]) { const crack = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.12, 0.008).translate(x, y, -0.165), av.mat('#2b2620', 1)); crack.rotation.z = rot; av.head.add(crack); }
  const crest = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 5).translate(0, 0.38, 0.02), feather); crest.rotation.x = -0.4; av.head.add(crest);
  av.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.userData.ice) (o as THREE.Mesh).castShadow = true; });
  return av;
}

export function createAvatar(kind: AvatarKind, slot: number): Avatar {
  return kind === 'warden' ? buildWarden() : kind === 'raven' ? buildRaven() : buildSurvivor(slot);
}

// ---------------------------------------------------------------- first-person arms
export class FpArms {
  group = new THREE.Group(); l = new THREE.Group(); r = new THREE.Group(); private t = 0; private atk = 0; private use = 0; private bob = 0;
  constructor(public hunter: boolean, kind: AvatarKind, slot: number) {
    const skin = new THREE.MeshStandardMaterial({ color: hunter ? (kind === 'raven' ? '#e6dfcb' : '#8e8b7c') : SKIN[slot % 4], roughness: 0.8, depthTest: false });
    const sleeve = new THREE.MeshStandardMaterial({ color: hunter ? (kind === 'raven' ? '#20232f' : '#403e37') : SLOT_COLORS[slot % 4], roughness: 0.9, depthTest: false });
    const len = hunter ? 1.5 : 0.7;
    for (const [g, side] of [[this.l, -1], [this.r, 1]] as const) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(hunter ? 0.035 : 0.05, hunter ? 0.05 : 0.065, len, 8).rotateX(Math.PI / 2).translate(0, 0, -len / 2), sleeve); arm.renderOrder = 999; g.add(arm);
      const hand = new THREE.Group(); hand.position.z = -len; g.add(hand);
      if (hunter) for (let i = 0; i < 5; i++) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, kind === 'raven' ? 0.3 : 0.26, 5).rotateX(Math.PI / 2).translate(0, 0, -0.14), skin); f.rotation.y = (i - 2) * 0.16; f.rotation.x = 0.1; f.renderOrder = 999; hand.add(f); }
      else { const h = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), skin); h.renderOrder = 999; hand.add(h); }
      g.position.set(side * (hunter ? 0.42 : 0.32), hunter ? -0.5 : -0.38, hunter ? -0.1 : -0.15); g.rotation.set(0.15, -side * 0.12, 0);
      this.group.add(g);
    }
    this.group.traverse((o) => { o.frustumCulled = false; });
  }
  update(dt: number, moving: number, attack: boolean, usePress: boolean, reduceMotion: boolean) {
    this.t += dt; this.bob += dt * moving * 2.2;
    if (attack) this.atk = 1; if (usePress) this.use = 1;
    this.atk = Math.max(0, this.atk - dt * 2.2); this.use = Math.max(0, this.use - dt * 3);
    const b = reduceMotion ? 0 : Math.sin(this.bob) * 0.02 * Math.min(1, moving / 3), sway = reduceMotion ? 0 : Math.sin(this.t * 1.4) * 0.006;
    const a = this.atk > 0 ? Math.sin((1 - this.atk) * Math.PI) : 0;
    this.l.position.y = (this.hunter ? -0.5 : -0.38) + b + sway; this.r.position.y = (this.hunter ? -0.5 : -0.38) - b + sway;
    this.r.rotation.x = 0.15 + a * 0.9 - this.use * 0.35; this.r.position.z = (this.hunter ? -0.1 : -0.15) - a * 0.4 - this.use * 0.15; this.r.rotation.y = -0.12 - a * 0.5;
    this.l.rotation.x = 0.15 - this.use * 0.1; this.l.position.z = (this.hunter ? -0.1 : -0.15) - a * 0.2;
  }
}
