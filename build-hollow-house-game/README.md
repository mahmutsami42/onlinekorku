# HOLLOW HOUSE: THE LAST EXIT (Turkish UI: "SON ÇIKIŞ")

A first-person, 4-player online asymmetric chase game in a bright, daytime 3D open world centred on an abandoned
wooden mansion. 3 survivors vs 1 hunter (Classic) or 2 vs 2 (Double Hunt); humans and server-side bots mix freely.
The UI is Turkish (centralised string table `src/shared/strings.ts`, English stub included). Code and docs are English.
Everything (map, characters, textures, sounds, names) is original and procedural — no copyrighted assets.

> **Carefully crafted by Sami.** (shown at the bottom of the main menu)

## Architecture (and an honest deviation from the brief)

The brief asked for a Vite client + Colyseus (WebSocket) server monorepo. This repository is a **Next.js 16 app** that the
hosting platform builds and starts with `next start`, which cannot upgrade WebSockets. So the stack is:

| Layer | Implementation |
|---|---|
| Client | React + Three.js (`src/client`: `ui/`, `game/`, `audio/`, `network/`) |
| Transport | **Server-Sent Events** (server→client snapshots/events) + **HTTP POST** (client→server inputs). Sequenced inputs, ~15 Hz snapshots, client-side prediction + reconciliation, ~100 ms interpolation. |
| Server | Authoritative 30 Hz simulation in plain TypeScript (`src/server`): `game/match.ts` (all rules), `game/bots.ts`, `rooms/hub.ts` (rooms, lobby, sessions), `rooms/rules.ts` (codes, hunter selection). Runs inside the Next.js Node process (`src/app/api/game/*`). |
| Shared | `src/shared`: constants, **one map definition** (`map.ts`), terrain heightfield (`terrain.ts`), kinematic collision shared by client prediction and server authority (`collision.ts`), navigation graph (`nav.ts`), world/spawn/item rules (`world.ts`), protocol, strings |
| Tests | Vitest (`tests/`), headless bot simulation (`scripts/simulate.ts`), live-server smoke test (`scripts/smoke.ts`) |

The hub is transport-agnostic (`Sink` interface), so moving it behind a WebSocket/Colyseus room later is a thin adapter.
Physics is a custom shared kinematic module (circle-vs-AABB with sliding, stairs, doors) rather than Rapier; the *same* code
and collider data run on client and server. The tick/state live in memory in one Node process (no horizontal scaling; a
restart ends running matches). PostgreSQL is only used by the template's `/api/health` check.

## Commands

```bash
npm install
npm run dev          # client + game server together (one Next.js process) on http://localhost:3000
npm run build        # production build
npm start            # serve the production build (client + game server)
npm run typecheck
npm test             # 44 Vitest tests (rules, map validator, hub, client scene construction)
npm run simulate     # headless server-side bot matches (classic + double); fails on an invalid result
npm run smoke        # 4 simulated clients over real SSE/POST against a running server (GAME_URL=http://localhost:3000)
```

`.env.example` lists `NEXT_PUBLIC_GAME_SERVER_URL` (optional) and `DATABASE_URL` (template health check). No secrets are used.

## Playing

1. Open `http://localhost:3000`, type a name.
2. **Private room**: "Özel Oda Kur" → share the 5-character code or the invite link (`/?room=CODE`). Others use "Odaya Katıl".
   Test with several browser tabs (each tab is a separate session) or several devices.
3. **Quick match** fills empty slots with bots after 30 s (visible countdown, cancel button). **Solo practice** = 1 human + 3 bots.
4. In the lobby the host picks mode, hunter selection (random / volunteer / host choice), lives (1–5), adds/removes bots, kicks.
   When all four slots are filled and ready, a 5 s countdown starts, roles are revealed, and the match begins.

Controls — desktop: WASD, mouse, Shift (stealth, exactly 50 % speed), E (interact, hold for timed actions), Q (bonus item),
T (trap, hunter), left mouse (attack, hunter), G (hold: ping wheel, move mouse, release), Tab (hold: map/objectives),
X/Z/C drop items, Esc (settings; the online match is **not** paused). Mobile: virtual joystick, drag right side to look, buttons for
Interact / Stealth toggle / Bonus / Ping / Map / Attack / Trap, size/opacity settings, safe-area aware, landscape hint.

### Testing on a phone on the local network

```bash
npm run dev -- -H 0.0.0.0     # or: npm run build && npm start -- -H 0.0.0.0
```
Open `http://<your-computer-LAN-IP>:3000` on the phone (same Wi-Fi). Audio starts on the first tap on a menu button.
(Clipboard copy needs HTTPS on some browsers; a textarea fallback is used.)

## Rules implemented (all server-authoritative)

* Timeline: hunters spawn in the entrance hall and are frozen for **10 s** (they may look around); no footstep/door/item noise markers
  are generated during that window; at t=10 s they are released (distant growl) and the **8:00 timer starts**. No head start exists.
* Spawn buff (match start and every respawn, exactly 5 s): 2× speed, shield (cannot be caught, cannot trigger traps, traps cannot be placed
  on them; own actions still work), ~40 % opacity with a shimmering bubble fading over the last second. Not granted after escape/elimination.
* Spawns: every survivor in a different zone from predefined points, ≥30 m path distance and no line of sight to the hunter spawn; respawns use
  the same rules (zone no living survivor occupies when possible). Spawn/item points are snapped to the shared navigation graph.
* Lives (default 3), 15 s respawn, carried items dropped at a reachable nav-node near the catch. Win rules for 3v1 (2 must escape) and 2v2 (1 must
  escape) including early hunter wins. Results screen with server-computed awards (Sessiz Gölge, Tuzak Mıknatısı, Kıl Payı, Takım Oyuncusu, Tuzak Ustası, En Hızlı Yakalama).
* Escape routes (exactly two): **front door** (bolt cutters 3 s + key 2 s, progress persists on the door, then open and walk out) and **garage car**
  (fuel 4 s + car key 2 s, 4 s boarding window, up to 3 survivors within 4 m board with E). Four essential items spawn at random reachable points; the
  two items of a route never share a zone. Plus 4 single-use bonus items (2 freeze, 2 flash).
* Survivor-only passages (crawlspace, one-way laundry chute, hidden bookshelf), hiding spots with animated entry/exit. **Hiding fairness design**: a hunter
  that has line of sight to the entry animation can pull the survivor out after a short 0.4 s interaction; otherwise a validated 2.5 s "search" hold within 1.9 m is
  needed. Empty spots just report "nobody here". A pulled survivor is stunned for 1 s.
* Noise: only survivors generate hunter map markers (jittered, no player id, fading 2–3 s, hunter clients only). Footsteps at normal speed; none while sneaking;
  doors, drops, glass, chute landing, exit mechanics, traps, disarming and bonus items are noisy even while sneaking.
* Traps: 20 s shared cooldown, max 3 active, 60 s expiry, forbidden near spawns/exits/passage mouths, 50 % slow for 5 s without stacking, 3 s disarm.
* Freeze 2 s / flash white-out 5 s (audio untouched, subtle landmark cue toward the nearest exit, never a player position) / 8 s immunity afterwards; range 12 m, LOS and aim validated.
* Information hiding: public room state contains only lobby data. In-match snapshots are per client: enemies only within 55 m **and** line of sight; teammates always;
  survivors get a coarse danger level 0–3 (never positions); pings are team-only; eliminated survivors can only spectate living teammates in first person.
* Lag compensation: attacks rewind targets by the client-reported latency clamped to 150 ms. Inputs are sequenced, replay-guarded, rate-limited and time-budgeted (anti speed-hack).
* Reconnect: 30 s grace (the character stands still); afterwards a bot takes over. Leaving mid-match hands the character to a bot immediately.

## Replacing assets (GLB, textures, audio)

Everything ships with procedural fallbacks and the game launches with **zero missing-file requests**. To use licensed assets:

* **Models**: put e.g. `public/assets/models/car.glb` there and list it in `public/assets/manifest.json`: `{"models":{"car":"/assets/models/car.glb"}}`.
  `src/client/game/assets.ts` loads listed files and falls back silently. Characters are built in `src/client/game/avatars.ts` (`buildSurvivor/buildWarden/buildRaven`);
  replace those builders with a GLB loader that exposes the same `Avatar.update(dt, AvatarState)` interface (rig bones → the animation channels already blend smoothly).
  Environment props are generated in `src/client/game/world.ts` from `src/shared/map.ts` — the colliders always come from the map data, so swap visuals only.
* **Textures**: `src/client/game/textures.ts` generates albedo/normal/roughness sets; replace `makeTexSet()` with `TextureLoader` calls (set `colorSpace = SRGBColorSpace` for albedo).
* **Audio**: add `{"audio":{"door":"/assets/audio/door.ogg"}}` to the manifest; decoded samples override the synthesized sound of that kind
  (`step, hstep, door, glass, trap, pickup, drop, cut, unlock, fuel, car, chute, bonus, growl, hit, respawn`). Only use original or redistributable audio and list it in `CREDITS.md`.

## Deployment

* **Production needs HTTPS** (so the browser allows secure contexts) and a **long-lived Node process** that holds game state and supports streaming responses
  (SSE) — a static upload alone is **not** enough, and serverless platforms with short request limits or multiple instances will not work (rooms live in memory of one process).
  Deploy the whole Next.js app (`npm run build && npm start`) on a VM/container host behind a TLS reverse proxy; disable response buffering/compression for `/api/game/stream`
  (the route already sends `X-Accel-Buffering: no` and `Cache-Control: no-transform`).
* Hosting client and game server on different origins is supported experimentally: build the client with `NEXT_PUBLIC_GAME_SERVER_URL=https://game.example.com`
  (the API routes send permissive CORS headers). The page itself is static-renderable (`/`), but the app is not configured for `output: 'export'` because it contains the API routes.
* Nothing in the repo requests the microphone; there is no voice chat.

## Verification status (be honest)

Verified by running it in the sandbox: typecheck, production build, 44 Vitest tests (rules/timeline, speed buff, shield, spawns over 120 seeds, noise privacy, catches, lives, respawn,
win conditions, traps, bonus items, passages, hiding, both escape routes end to end, item randomisation over 300 seeds, map connectivity validator, bots obeying the same rules,
in-process 4-client hub smoke test incl. quick-match bot fill), headless bot matches (`npm run simulate`), a 4-client smoke test against the **running production server** over
real SSE/POST, and construction of the full 3D scene/avatars/animations in Node (WebGL stubbed).

**Not verified**: no GPU/browser was available in the sandbox, so actual rendering, shader compilation, visual quality, frame rate, Web Audio output, pointer lock, touch input and
real-phone play have **not** been seen or heard by me. Expect visual/tuning issues on first browser run.

## Known limitations

* Transport is HTTP+SSE rather than WebSocket (higher latency/overhead; inputs are batched at ≤20 Hz). Single process, in-memory rooms.
* Visuals are procedural low-poly "stylised" art, **not photorealistic**: no SSAO, bloom only on the High preset, one tuned shadow map (no cascades), basic alpha transparency for the
  spawn-buff ghost effect (no depth pre-pass), terrain LOD seams are possible, grass/trees are instanced but there is no per-chunk culling of instances.
* Map: all listed areas exist (mansion with 4 levels, garden, barn, windmill, chapel ruin, camp, dock, bridge, gas station, hilltop cabin, roads, lake, stream, boundary fence/cliff-rocks/tree line)
  but are compact; the barn has no hay loft, the "lookout" is a hilltop cabin, only the front door and garage are locked (other doors are merely some noisy), and there is a single fixed mansion layout.
* Surface sounds cover wood/carpet/tile/concrete/metal/glass/gravel/soil/grass/water, but glass appears only on three small patches. Wall occlusion is a simple server-computed LOS flag → low-pass.
* Bots: path-follow on the shared navigation graph, search public item-spawn candidates, flee/hide/use bonus items, hunters investigate noise markers and search nearby hiding spots; they do not use the
  survivor-only passages, do not ping, and are not tuned for skill levels.
* Graphics quality changes apply fully the next time a match is entered. Captions cover a subset of sounds.
* Balance numbers (speeds, ranges) are reasonable first guesses and untuned by real playtests.
