'use client';
// Optional licensed asset pipeline. Every loader resolves to null when the file is absent, and the game then keeps
// its procedural fallback — so the game never logs missing-file errors. Drop files into public/assets/ (see README).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export interface AssetManifest { models?: Record<string, string>; audio?: Record<string, string> }

let manifest: Promise<AssetManifest> | null = null;
/** public/assets/manifest.json lists the optional files that actually exist (empty by default). */
export function loadManifest(): Promise<AssetManifest> {
  if (!manifest) manifest = fetch('/assets/manifest.json').then((r) => (r.ok ? (r.json() as Promise<AssetManifest>) : {})).catch(() => ({}));
  return manifest;
}

export async function tryLoadGLB(key: string): Promise<THREE.Group | null> {
  const m = await loadManifest(); const url = m.models?.[key]; if (!url) return null;
  try { const g = await new GLTFLoader().loadAsync(url); return g.scene; } catch { return null; }
}

/** Replaces the procedural car with public/assets/models/car.glb when the manifest lists it. */
export async function applyModelOverrides(world: { car: THREE.Group }) {
  const car = await tryLoadGLB('car');
  if (car) { world.car.clear(); world.car.add(car); }
}

export async function registerAudioOverrides(register: (kind: string, url: string) => Promise<void>) {
  const m = await loadManifest();
  for (const [k, url] of Object.entries(m.audio ?? {})) await register(k, url);
}
