// Headless server-side bot match. Exits non-zero if the match does not finish with a valid result.
import { Match } from '../src/server/game/match';
import { TICK_DT, FREEZE_S, MATCH_S } from '../src/shared/constants';

function run(mode: 'classic' | 'double', seed: number) {
  const ids = ['b0', 'b1', 'b2', 'b3'];
  const m = new Match({
    players: ids.map((id, i) => ({ id, name: `Bot ${i}`, isBot: true, slot: i })),
    mode, lives: 3, hunterIds: mode === 'classic' ? ['b0'] : ['b0', 'b1'], seed,
  });
  const t0 = Date.now();
  let ticks = 0;
  while (m.phase !== 'ended' && ticks < (FREEZE_S + MATCH_S + 5) / TICK_DT) { m.tick(TICK_DT); ticks++; }
  const r = m.results;
  if (!r) throw new Error('match did not end');
  console.log(`[${mode} seed=${seed}] winner=${r.winner} reason=${r.reason} sim=${(m.t).toFixed(0)}s wall=${((Date.now() - t0) / 1000).toFixed(1)}s escaped=${r.escaped.length} eliminated=${r.eliminated.length}`);
  console.log('  stats:', r.players.map((p) => `${p.name}:${p.role[0]} steps=${p.steps} catches=${p.catches} traps=${p.trapsPlaced}/${p.traps} esc=${p.escaped} lives=${p.lives}`).join(' | '));
  console.log('  awards:', r.awards.map((a) => `${a.key}=${a.name}`).join(', '));
  return r;
}
const seeds = process.argv[2] ? [Number(process.argv[2])] : [1, 2];
for (const s of seeds) { run('classic', s); run('double', s + 100); }
console.log('simulation OK');
