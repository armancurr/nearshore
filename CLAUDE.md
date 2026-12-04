# Nearshore: agent guide

First-person multiplayer survival / escape race. **The design source of truth is [docs/game-plan.md](docs/game-plan.md).** Read the relevant section before starting a feature. Track status in [PROGRESS.md](PROGRESS.md).

## Workflow rules

- **One feature per session.** Finish it, play-test it, commit it.
- **Every phase ends playable.** Don't leave the game in a broken state between commits.
- **New ideas go into [LATER.md](LATER.md)**, not into the current phase.
- **Commit after every working feature** (typecheck + tests green first).
- Update `PROGRESS.md` when a task or phase is done.

## Commands

```sh
pnpm install
pnpm dev            # browser on :5173 (next free port if taken); the Worker + MatchDO run inside Vite via @cloudflare/vite-plugin, so worktrees never collide
pnpm typecheck      # tsc in every workspace (TypeScript 7)
pnpm test           # vitest across packages/*
pnpm build          # client bundle + server dry-run bundle
pnpm deploy:dev     # deploy the Worker to the dev environment
bun run deploy      # prod: typecheck + tests, build the client, deploy the prod Worker (serves the game and /health); also `pnpm run deploy`
pnpm --filter @nearshore/tools-assets trees                # rebuild trees.glb (EZ-Tree trees and bushes, tools/assets/README.md)
pnpm --filter @nearshore/tools-assets plants               # rebuild plants.glb from Poly Haven plant scans
pnpm --filter @nearshore/tools-assets terrain              # rebuild terrain textures (downloads CC0 sources)
pnpm --filter @nearshore/tools-assets rocks                # rebuild rocks.glb from Poly Haven rock scans
pnpm --filter @nearshore/tools-assets props                # rebuild props.glb (item models) from Poly Haven scans
pnpm --filter @nearshore/tools-assets marina               # rebuild marina.glb (pier sections, the old motorboat, the jet ski, the dirt bike)
GITHUB_TOKEN=$(gh auth token) pnpm --filter @nearshore/tools-assets avatars   # rebuild the player bodies (Microsoft Rocketbox, needs Blender)
pnpm --filter @nearshore/tools-assets horses               # rebuild horse.glb (re-rigged CC-BY draft horse with its gaits, needs Blender)
```

**Islands:** only Ashpeak is in play (`ISLANDS` in `packages/sim/src/archipelago.ts`): a big wooded island with an eroded escarpment massif (`sim/massif.ts`: two unbroken cliff bands, the Wall and the summit cliffs) climbed only by its three paths; Harrow Ridge, Glasswater and Gullcliff are in `PARKED_ISLANDS`.

**World features:** escapes, the Nearshore ship, buildings, rock shelters and bikes are switched off (horses are on) in `WORLD_FEATURES` (`packages/sim/src/features.ts`) while the world is made faster and better looking; flip a flag to bring one back (`?escapes=all` forces escapes on for a play-test).

Play-test URL options: `?seed=N` (island), `?t=M` (start minute), `?escapes=all` or `?escapes=radio_mast,sunken_pod` (place these escapes instead of the seeded pick); online: `?match=<name>&name=<you>` joins a named match on the local server (`pnpm dev`; seed and clock come from the server, open in two tabs/browsers to see each other). `F3` stats, `[`/`]` clock speed; dev console has `nearshore.teleport(x, z)` / `nearshore.setMinute(m)` / `nearshore.give('fuel_can')` / `nearshore.items()` / `nearshore.sites()` / `nearshore.toStation(i)` / `nearshore.viewSite(i)` / `nearshore.launch(i)` (fix site i and start its launch) / `nearshore.ship()` (the Nearshore's pose) / `nearshore.escape()` / `nearshore.fixAll()` / `nearshore.spots()` / `nearshore.lookAt(nearshore.spots().console)` / `nearshore.terrain.trails` / `nearshore.islands()` / `nearshore.toIsland(2)` / `nearshore.toMarina(1)` (stand on island 1's pier) / `nearshore.places()` (huts, outposts, bunkers and their loot) / `nearshore.toPlace(i)` / `nearshore.toLoot(i, spot)` / `nearshore.viewPlace(i)` / `nearshore.shore()` (lagoon rocks, driftwood) / `nearshore.weather()` (now + forecast) / `nearshore.setWeather({ cloud, rain, fog, storm })` (hold a fixed sky; no argument returns to the forecast) / `nearshore.flash()` / `nearshore.vehicles()` (boats first, then jet skis, then bikes, then horses) / `nearshore.board(i)` / `nearshore.toVehicle(i)` (stand beside it) / `nearshore.camera({x,y,z}, {x,y,z})` (parked dev camera; `nearshore.camera()` returns) / `nearshore.net` (online state) / `nearshore.renderer`, `nearshore.view` (the three.js renderer and view camera, for profiling). `M` opens the map. Vehicles: `E` at a boat, jet ski, dirt bike or horse gets on (W/S throttle and brake/reverse, A/D steer, mouse orbits the chase camera; on a horse W canters and sprint gallops), `E` again steps off (onto the pier, the beach, into the water, or beside the bike or horse). `V` toggles an over-the-shoulder view of your own body.

## Layout

| Path | What lives there | Hard rules |
|---|---|---|
| `apps/client` | Vite + Three.js client, HUD (HTML/CSS overlay) | No Phaser (§6.1). |
| `apps/server` | Cloudflare Worker + Durable Objects (`MatchDO`) | Run `pnpm --filter @nearshore/server cf-typegen` after editing `wrangler.jsonc`. DO migrations are append-only. |
| `packages/shared` | Protocol, message types, constants | Bump `PROTOCOL_VERSION` on any breaking wire change. |
| `packages/sim` | Deterministic game simulation | **No DOM, Three.js, Cloudflare or `Math.random()`.** Use `createRng(seed)`. Same seed + inputs = same result. |
| `packages/content` | Typed, zod-validated content definitions (§5.6) | New escape/animal/weapon/item = new definition, not engine code. |
| `tools/` | Bots, asset scripts | |
| `supabase/migrations` | Versioned SQL migrations | RLS on every table. |
| `assets/CREDITS.md` | Third-party asset log | Every asset is recorded here before it's committed. |

Internal packages export TypeScript source directly (`"exports": "./src/index.ts"`); there is no package build step. Imports use explicit `.ts` extensions.

## Conventions

- **Colors:** only in `apps/client/src/theme/palette.ts`. No hex colors in scene, gameplay or CSS. The HUD reads `--ui-*` CSS variables set from the palette.
- **Art:** realistic-leaning (§3.1): eroded terrain with CC0 PBR ground textures (Poly Haven, ambientCG); models must hold up next to it. Search for free CC0 assets before modeling anything (§8).
- **Server is authoritative.** Clients send inputs only; never trust the client (§7.6).
- **Secrets:** the service/secret Supabase key lives only in Worker secrets. `.dev.vars` and `.env*` are gitignored.
- Strict TS (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). Prefer small pure functions in `sim` with unit tests.

## Environments

| | Dev | Staging | Prod |
|---|---|---|---|
| Worker | `nearshore-server-dev` → https://nearshore-server-dev.armanenv.workers.dev (API only; the client runs on Vite) | `--env staging` (not deployed yet) | `nearshore-server-prod` → https://nearshore-server-prod.armanenv.workers.dev (the game + API, `bun run deploy`) |
| Supabase | `nearshore-dev` (ref `pjgrrfggzkhknrwvtnat`, linked) | TBD | TBD |

The Supabase DB password is in `supabase/.env.local` (gitignored). Client keys are in `apps/client/.env.local` (see `.env.example`).
