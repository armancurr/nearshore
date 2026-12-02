<p align="center">
  <img src="apps/client/public/icon-512.png" width="128" alt="Nearshore icon" />
</p>

<h1 align="center">NEARSHORE</h1>

<p align="center"><em>Eight strangers. One dying world. One seat off the globe.</em></p>

---

Nearshore is a first-person multiplayer survival race for up to 8 players, with a realistic-leaning look. The colony world is collapsing. One rescue ship, the **Nearshore**, is still in orbit with **one empty seat**, and it leaves as soon as someone docks.

Players spread across 8 jungle islands and have 30 minutes to scavenge parts, find repair guides, fix a broken escape route (space station, silo, sunken pod, sky tether, and others) and launch. Wildlife hunts them along the way, and rivals can knock them out, loot them and sabotage their repairs. The first player to dock wins. Everyone else goes down with the world.

> **Status:** early development. A full solo match works (scavenge, repair the Summit Space Station, launch or lose at 30:00), with a multiplayer foundation underneath; the world (more islands, escapes, the Nearshore, weather, wildlife, vehicles) is being built solo before multiplayer resumes. See [PROGRESS.md](PROGRESS.md) and the full [game design document](docs/game-plan.md).

## Match timeline

| Time | Phase | |
|---|---|---|
| 0–10 min | Dawn / Day | Land, explore, scavenge |
| 10–20 min | Dusk / Night | Low visibility, predators more active, night-only clues |
| 20–30 min | Collapse | Earthquakes, fires, storms, islands break apart |
| 30:00 | World ends | Everyone still on the globe loses |

## Tech stack and repository layout

The browser runs Three.js r187 over WebGL 2 with a Vite and TypeScript client, a DOM HUD, and native pointer lock and gamepad input. The Worker uses a SQLite-backed Durable Object per online match. The TypeScript simulation supplies both the authoritative server tick and client prediction. See the [engineering audit](docs/engineering-audit.md) for the full layout, profiling setup, graphics tradeoffs, and searchable source snapshot.

## Getting started

Requires Node 24+ (see `.nvmrc`) and pnpm 12.

```sh
pnpm install
pnpm dev          # open http://localhost:5173 for the game, health and match sockets
```

| Command | |
|---|---|
| `pnpm dev` | Run client and server together |
| `pnpm typecheck` | Type-check every workspace |
| `pnpm test` | Run unit tests (vitest) |
| `pnpm build` | Build the client and bundle the server |
| `pnpm deploy:dev` | Deploy the server to the Cloudflare dev environment |

### Playing the current build

Click the page to capture the mouse (or press any gamepad button). WASD / left stick to move, mouse / right stick to look, Shift to sprint, Space to jump, E to pick up / inspect / hold to repair, G to drop, Tab for the fault list, Esc to pause. Find parts along the trails, inspect the station on the summit, repair every fault, board the rocket and escape before 30:00. `F3` (or `` ` ``) shows stats; `[` and `]` change the clock speed (×1, ×5, ×20, ×60) so you can watch dawn turn to night.

URL options: `?seed=7` picks a different island, `?t=12` starts the clock at minute 12. `?match=test&name=Ann` joins a named match on the local server instead (open it in two browsers to see each other move). In dev builds the console has `nearshore.teleport(x, z)`, `nearshore.setMinute(m)`, `nearshore.give('fuel_can')` and more (see CLAUDE.md).

The client uses the page's origin. Local Vite proxies game API and WebSocket requests to Wrangler on loopback port 8787. Set `VITE_SERVER_URL` in `apps/client/.env.local` when using an external Worker.

Ultra is the default. It uses 2K terrain and rock scans, planar water reflections, finer grass, and 4096² shadows. Use `?quality=balanced` for a lighter mode on an M2, or `?quality=ultra&scale=0.65` to retain the Ultra materials at a smaller framebuffer. Other presets are `high` and `performance`. Press `F3` or use `?stats=1` to see timings and draw counters.

## Assets & credits

The landscape uses CC0 photo scans and procedural trees and grass. Every third-party asset is credited in [assets/CREDITS.md](assets/CREDITS.md).
