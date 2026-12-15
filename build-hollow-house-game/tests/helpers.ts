import { Match, type MP } from '../src/server/game/match';
import { TICK_DT } from '../src/shared/constants';
import { resolveLevelY } from '../src/shared/collision';
import type { Cmd } from '../src/shared/protocol';

export const IDS = ['h', 'a', 'b', 'c'];
export function mk(mode: 'classic' | 'double' = 'classic', seed = 1, lives = 3): Match {
  return new Match({
    players: IDS.map((id, i) => ({ id, name: id.toUpperCase(), isBot: false, slot: i })),
    mode, lives, hunterIds: mode === 'classic' ? ['h'] : ['h', 'a'], seed,
  });
}
export function place(p: MP, x: number, z: number, level = 1) { p.x = x; p.z = z; p.level = level; resolveLevelY(p); }
export function run(m: Match, secs: number) { const n = Math.round(secs / TICK_DT); for (let i = 0; i < n; i++) m.tick(TICK_DT); }
let seq = 1000;
export const cmd = (mz = 0, yaw = 0, f = 0, mx = 0, lag = 0): Cmd => ({ seq: seq++, dt: TICK_DT, mx, mz, yaw, pitch: 0, f, lag });
/** Drive a player by feeding one command per tick through the real input queue. */
export function drive(m: Match, id: string, secs: number, mz: number, yaw: number, f = 0) {
  const n = Math.round(secs / TICK_DT);
  for (let i = 0; i < n; i++) { m.pushCmds(id, [cmd(mz, yaw, f)]); m.tick(TICK_DT); }
}
/** Put all four players far apart in open ground (outdoors, level 1). */
export function openField(m: Match) {
  const pts: [number, number][] = [[0, 40], [30, 40], [-30, 40], [0, 70]];
  m.players.forEach((p, i) => { place(p, pts[i][0], pts[i][1]); });
}
export const HUNTER_FACING_NORTH = 0;
