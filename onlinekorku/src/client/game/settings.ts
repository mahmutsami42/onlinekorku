'use client';
// Persistent player settings (localStorage) with a tiny subscribe API.

export type Quality = 'low' | 'medium' | 'high';
export interface Settings {
  quality: Quality; sens: number; fov: number; master: number; music: number; sfx: number; ambience: number;
  reduceMotion: boolean; reduceFx: boolean; captions: boolean; touchSize: number; touchOpacity: number; stealthToggle: boolean; name: string;
}
const KEY = 'hollow-house-settings-v1';

export const isTouchDevice = () => typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0) && window.matchMedia('(pointer: coarse)').matches;

export function defaults(): Settings {
  const touch = isTouchDevice();
  return {
    quality: touch ? 'low' : 'medium', sens: 1, fov: 75, master: 0.8, music: 0.5, sfx: 0.9, ambience: 0.7,
    reduceMotion: false, reduceFx: false, captions: false, touchSize: 1, touchOpacity: 0.7, stealthToggle: true, name: '',
  };
}

let cur: Settings | null = null;
const subs = new Set<() => void>();

export function getSettings(): Settings {
  if (cur) return cur;
  cur = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) cur = { ...cur, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return cur!;
}
export function updateSettings(p: Partial<Settings>) {
  cur = { ...getSettings(), ...p };
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
export function subscribeSettings(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }

export const QUALITY = {
  low: { pixelRatio: 1, shadow: 1024, grass: 3500, tex: 128, draw: 150, bloom: false, shadowDist: 30 },
  medium: { pixelRatio: 1.5, shadow: 2048, grass: 12000, tex: 256, draw: 260, bloom: false, shadowDist: 40 },
  high: { pixelRatio: 2, shadow: 4096, grass: 24000, tex: 512, draw: 360, bloom: true, shadowDist: 50 },
} as const;
