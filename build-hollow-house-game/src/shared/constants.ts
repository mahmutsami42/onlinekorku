// Shared game constants. All gameplay numbers live here so server, client, bots and tests agree.

export const TICK_HZ = 30;
export const TICK_DT = 1 / TICK_HZ;
export const SNAP_HZ = 15;
export const MAX_PLAYERS = 4;

// Timeline (server seconds since match start)
export const FREEZE_S = 10; // hunters frozen, noise suppressed
export const MATCH_S = 480; // 8 minutes, starts at FREEZE_S
export const BUFF_S = 5; // spawn buff length
export const BUFF_FADE_S = 1;
export const RESPAWN_S = 15;
export const RECONNECT_GRACE_S = 30;
export const QUICK_FILL_S = 30;
export const START_COUNTDOWN_S = 5;

// Movement
export const SURVIVOR_SPEED = 4.0;
export const HUNTER_SPEED = 4.6;
export const BUFF_SPEED_MULT = 2;
export const STEALTH_MULT = 0.5;
export const SLOW_MULT = 0.5;
export const SLOW_S = 5;
export const SURVIVOR_RADIUS = 0.4;
export const HUNTER_RADIUS = 0.5;
export const SURVIVOR_EYE = 1.65;
export const HUNTER_EYE = 2.05;

// World
export const WORLD_SIZE = 250;
export const WORLD_HALF = WORLD_SIZE / 2;
export const BOUND = 121; // hard clamp
export const BOUND_WARN = 112;
export const LEVEL_Y: Record<number, number> = { 0: -3, 1: 0, 2: 3.2, 3: 6.2 };
export const WATER_Y = -0.25;
export const DEEP_WATER = -1.1;

// Combat
export const ATTACK_CD = 1.2;
export const ATTACK_RANGE = 1.6;
export const LAG_COMP_MAX_MS = 150;
export const HISTORY_S = 0.5;

// Interaction durations
export const CUT_CHAIN_S = 3;
export const UNLOCK_S = 2;
export const FUEL_S = 4;
export const CAR_START_S = 2;
export const CAR_WINDOW_S = 4;
export const CAR_BOARD_RANGE = 4;
export const DISARM_S = 3;
export const HUNTER_SEARCH_S = 2.5;
export const HIDE_ANIM_S = 1.0;
export const INTERACT_RANGE = 2.2;

// Bonus items
export const FREEZE_S_EFFECT = 2;
export const FLASH_S_EFFECT = 5;
export const EFFECT_IMMUNITY_S = 8;
export const BONUS_RANGE = 12;
export const BONUS_AIM_DOT = 0.93;

// Traps
export const TRAP_COOLDOWN_S = 20;
export const TRAP_MAX = 3;
export const TRAP_LIFE_S = 60;
export const TRAP_TRIGGER_R = 0.9;

// Noise / awareness
export const NOISE_FADE_S = { quiet: 2, normal: 2.5, loud: 3 };
export const STEP_NOISE_DIST = 2.2; // meters between footstep noises at normal speed
export const DANGER_RANGES = [15, 10, 5]; // level1 <15, level2 <10, level3 <5
export const VIEW_RANGE = 55;
export const HEAR_RANGE = 24;
export const NEAR_MISS_R = 5;
export const PING_LIFE_S = 8;
export const PING_COOLDOWN_S = 1.5;

export const ITEM_KINDS = ['bolt', 'frontKey', 'fuel', 'carKey'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const BONUS_KINDS = ['freeze', 'flash'] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];
export const ROUTE_ITEMS: Record<'front' | 'car', ItemKind[]> = {
  front: ['bolt', 'frontKey'],
  car: ['fuel', 'carKey'],
};

export const PING_KINDS = ['item', 'help', 'flee', 'warn', 'trap'] as const;
export type PingKind = (typeof PING_KINDS)[number];

export const SLOT_COLORS = ['#ff4d4d', '#ffb020', '#2fbf71', '#2d8cff'];
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LEN = 5;

export type GameMode = 'classic' | 'double';
export type HunterSelect = 'random' | 'volunteer' | 'host';
export type HunterKind = 'warden' | 'raven';
export const hunterCount = (m: GameMode) => (m === 'classic' ? 1 : 2);
export const escapeNeeded = (m: GameMode) => (m === 'classic' ? 2 : 1);

export const NAME_MAX = 16;
