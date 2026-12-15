// Multi-client smoke test against a RUNNING server (npm run build && npm start, then npm run smoke).
// Simulates 4 browser clients in one room over the real SSE + POST transport.
const BASE = process.env.GAME_URL ?? 'http://localhost:3000';
interface Client { pid: string; key: string; name: string; room: any; snaps: any[]; errors: string[]; abort: AbortController }
const rid = (n: number) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
async function connect(name: string): Promise<Client> {
  const c: Client = { pid: rid(20), key: rid(24), name, room: null, snaps: [], errors: [], abort: new AbortController() };
  const res = await fetch(`${BASE}/api/game/stream?pid=${c.pid}&key=${c.key}&name=${name}`, { signal: c.abort.signal });
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
  (async () => {
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); if (!chunk.startsWith('data: ')) continue; const m = JSON.parse(chunk.slice(6)); if (m.t === 'room') c.room = m.room; else if (m.t === 'snap') { c.snaps.push(m.s); if (c.snaps.length > 400) c.snaps.shift(); } else if (m.t === 'err') c.errors.push(m.code); } } } catch { /* closed */ }
  })();
  return c;
}
const send = (c: Client, msg: unknown) => fetch(`${BASE}/api/game/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: c.pid, key: c.key, msg }) }).then((r) => r.ok);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function assert(c: boolean, m: string) { if (!c) { console.error('FAIL:', m); process.exit(1); } console.log('ok  ', m); }

(async () => {
  const h = await fetch(`${BASE}/api/health`); assert(h.ok, 'health endpoint');
  const cs = await Promise.all(['Ayse', 'Mehmet', 'Zeynep', 'Can'].map(connect));
  await sleep(500);
  await send(cs[0], { t: 'create', name: 'Ayse' }); await sleep(300);
  const code = cs[0].room?.code; assert(/^[A-HJ-NP-Z2-9]{5}$/.test(code ?? ''), `room code created (${code})`);
  for (const c of cs.slice(1)) await send(c, { t: 'join', name: c.name, code: code.toLowerCase() });
  await sleep(400);
  assert(cs[0].room.slots.filter(Boolean).length === 4, 'all four clients joined the room');
  const extra = await connect('Fifth'); await sleep(300); await send(extra, { t: 'join', name: 'Fifth', code }); await sleep(300);
  assert(extra.errors.includes('roomFull'), 'fifth client rejected (roomFull)');
  await send(cs[0], { t: 'cfg', mode: 'double', select: 'volunteer' }); await send(cs[1], { t: 'volunteer', v: true }); await sleep(200);
  for (const c of cs) await send(c, { t: 'ready', v: true });
  await sleep(500); assert(cs[0].room.phase === 'countdown', 'countdown started when all 4 ready');
  await sleep(9500);
  assert(cs[0].room.phase === 'playing', 'match started after countdown + role reveal');
  const hunters = cs.filter((c) => c.room.slots.find((s: any) => s.id === c.pid).role === 'hunter');
  assert(hunters.length === 2 && hunters.some((c) => c.name === 'Mehmet'), 'double hunt: 2 hunters, volunteer selected');
  const late = await connect('Late'); await sleep(200); await send(late, { t: 'join', name: 'Late', code }); await sleep(300);
  assert(late.errors.includes('started') || late.errors.includes('roomFull'), 'no join after start');
  // drive everyone forward for 4 s with sequenced inputs
  const seqs = cs.map(() => 1);
  for (let k = 0; k < 40; k++) { await Promise.all(cs.map((c, i) => send(c, { t: 'in', cmds: [0, 1].map(() => ({ seq: seqs[i]++, dt: 0.05, mx: 0, mz: 1, yaw: 0, pitch: 0, f: 0 })) }))); await sleep(100); }
  for (const c of cs) assert(c.snaps.length > 20, `${c.name} receives snapshots (${c.snaps.length})`);
  const surv = cs.filter((c) => !hunters.includes(c));
  const last = surv[0].snaps[surv[0].snaps.length - 1];
  assert(last.noise.length === 0, 'survivor snapshot carries no hunter map data');
  assert(!surv[0].snaps.some((s: any) => s.ev.some((e: any) => e.k === 'noise')), 'survivors never receive noise markers');
  assert(last.others.some((o: any) => cs.find((c) => c.snaps.length && o.id === c.pid && !hunters.includes(c))), 'teammates visible to survivors');
  const hs = hunters[0].snaps[hunters[0].snaps.length - 1];
  assert(hs.phase === 'freeze' || hs.phase === 'running', `hunter snapshot phase=${hs.phase}`);
  console.log('SMOKE OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
