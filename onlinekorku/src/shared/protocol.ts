// Wire protocol between client and server (JSON over HTTP POST / SSE).
import type { BonusKind, GameMode, HunterKind, HunterSelect, ItemKind, PingKind } from './constants';

export const F = { STEALTH: 1, USE_HELD: 2, USE_PRESS: 4, ATTACK: 8, TRAP: 16, BONUS: 32 } as const;

export interface Cmd { seq: number; dt: number; mx: number; mz: number; yaw: number; pitch: number; f: number; lag?: number }

export type C2S =
  | { t: 'create'; name: string; solo?: boolean }
  | { t: 'join'; name: string; code: string }
  | { t: 'quick'; name: string }
  | { t: 'cancelQuick' }
  | { t: 'leave' }
  | { t: 'ready'; v: boolean }
  | { t: 'cfg'; mode?: GameMode; select?: HunterSelect; lives?: number; picks?: string[] }
  | { t: 'volunteer'; v: boolean }
  | { t: 'addBot' }
  | { t: 'removeBot'; id: string }
  | { t: 'kick'; id: string }
  | { t: 'in'; cmds: Cmd[] }
  | { t: 'drop'; slot: number; n: number }
  | { t: 'ping'; kind: PingKind; x: number; z: number; level: number }
  | { t: 'rematch' };

export interface SlotView {
  id: string; name: string; bot: boolean; ready: boolean; volunteer: boolean; host: boolean; connected: boolean; role?: 'survivor' | 'hunter'; hk?: HunterKind; color: string;
}
export interface RoomView {
  code: string; mode: GameMode; select: HunterSelect; lives: number; hostId: string; phase: 'lobby' | 'countdown' | 'roles' | 'playing' | 'results';
  isPublic: boolean; countdown: number; quickLeft: number; slots: (SlotView | null)[]; picks: string[]; you: string;
}

export interface PlayerView {
  id: string; x: number; y: number; z: number; yaw: number; pitch: number; level: number;
  st: 'alive' | 'resp' | 'elim' | 'esc'; hide: 0 | 1 | 2; anim: string; spd: number;
  buff: number; frozen: boolean; blind: boolean; slow: boolean; stealth: boolean;
}
export interface RosterEntry {
  id: string; name: string; bot: boolean; slot: number; role: 'survivor' | 'hunter'; hk?: HunterKind; lives: number; st: PlayerView['st']; color: string;
}
export interface SelfView extends PlayerView {
  lives: number; respawnIn: number; buffLeft: number; slowLeft: number; inv: ItemKind[]; bonus: BonusKind | null;
  action: { kind: string; p: number } | null; prompt: { kind: string; id: string; dur: number } | null; danger: number;
  lastSeq: number; atkCd: number; trapCd: number; trapsActive: number; blindLeft: number; freezeLeft: number; immuneLeft: number;
  landmark?: { x: number; z: number }; travelP?: number; out?: boolean; carried?: string;
}
export interface ItemView { id: number; kind: string; x: number; z: number; level: number; bonus: boolean }
export interface TrapView { id: number; x: number; z: number; level: number; left: number }
export interface NoiseView { id: number; x: number; z: number; level: number; size: number; age: number; ttl: number; kind: string }
export interface Ev { id: number; k: string; p?: string; x?: number; y?: number; z?: number; l?: number; s?: string; n?: number; q?: string }

export interface Award { key: string; pid: string; name: string; value: number }
export interface PlayerStat {
  id: string; name: string; bot: boolean; role: 'survivor' | 'hunter'; hk?: HunterKind; slot: number; st: PlayerView['st']; lives: number; color: string;
  steps: number; traps: number; trapsPlaced: number; nearMiss: number; dropped: number; pings: number; catches: number; escaped: boolean; fastest: number;
}
export interface Results {
  winner: 'survivors' | 'hunters'; reason: 'escaped' | 'eliminated' | 'unreachable' | 'time'; escaped: string[]; eliminated: string[];
  players: PlayerStat[]; awards: Award[]; duration: number;
}

export interface Snap {
  tm: number; phase: 'freeze' | 'running' | 'ended'; freezeLeft: number; timeLeft: number;
  you: SelfView; others: PlayerView[]; roster: RosterEntry[];
  doors: { id: string; o: boolean }[]; items: ItemView[]; traps: TrapView[]; noise: NoiseView[];
  front: { cut: boolean; unlocked: boolean; open: boolean }; car: { fuel: boolean; started: boolean; window: number; boarded: number };
  escaped: number; need: number; mode: GameMode; ev: Ev[]; results?: Results;
}

export type S2C =
  | { t: 'hello'; pid: string }
  | { t: 'room'; room: RoomView | null }
  | { t: 'err'; code: string }
  | { t: 'snap'; s: Snap }
  | { t: 'kicked' }
  | { t: 'rematch' };
