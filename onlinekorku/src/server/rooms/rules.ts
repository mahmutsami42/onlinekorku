// Pure lobby rules: room codes and hunter selection (unit-tested).
import { ROOM_CODE_ALPHABET, ROOM_CODE_LEN, hunterCount, type GameMode, type HunterSelect } from '../../shared/constants';
import { shuffle, type Rng } from '../../shared/rng';

export function generateRoomCode(existing: { has(c: string): boolean }, rng: Rng = Math.random): string {
  for (let i = 0; i < 1000; i++) {
    let c = '';
    for (let k = 0; k < ROOM_CODE_LEN; k++) c += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length)];
    if (!existing.has(c)) return c;
  }
  throw new Error('room code space exhausted');
}

export function normalizeCode(s: unknown): string {
  return typeof s === 'string' ? s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LEN) : '';
}

export interface SelectInput {
  members: { id: string; isBot: boolean }[];
  mode: GameMode;
  method: HunterSelect;
  volunteers: string[];
  picks: string[];
  prev: string[];
  isPublic: boolean;
  rng: Rng;
}

/** Returns the ids of the hunter(s). Count = 1 (classic) or 2 (double hunt). */
export function selectHunters(inp: SelectInput): string[] {
  const need = hunterCount(inp.mode);
  const ids = inp.members.map((m) => m.id);
  const chosen: string[] = [];
  const fill = () => {
    // random fill that avoids repeating the previous hunter(s) when possible
    const rest = ids.filter((i) => !chosen.includes(i));
    const fresh = shuffle(inp.rng, rest.filter((i) => !inp.prev.includes(i)));
    const old = shuffle(inp.rng, rest.filter((i) => inp.prev.includes(i)));
    for (const i of [...fresh, ...old]) { if (chosen.length >= need) break; chosen.push(i); }
  };
  if (inp.method === 'host' && !inp.isPublic) {
    for (const p of inp.picks) if (ids.includes(p) && !chosen.includes(p) && chosen.length < need) chosen.push(p);
  } else if (inp.method === 'volunteer') {
    const humans = new Set(inp.members.filter((m) => !m.isBot).map((m) => m.id));
    const vols = shuffle(inp.rng, inp.volunteers.filter((v) => humans.has(v)));
    for (const v of vols) if (chosen.length < need) chosen.push(v);
  }
  fill();
  return chosen.slice(0, need);
}
