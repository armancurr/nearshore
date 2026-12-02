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

## Tech stack

- **Client:** Three.js · Vite · TypeScript · Rapier physics · custom input layer (pointer lock, keyboard, gamepad)
- **Server:** Cloudflare Workers + Durable Objects (one authoritative match per DO, SQLite checkpoints)
- **Shared:** deterministic simulation package that runs on the server as the authority and on the client for prediction
- **Data:** Supabase (Postgres + Auth), Cloudflare Queues, R2 for assets
- **Content:** zod-validated, data-driven definitions for escapes, faults, wildlife, weapons and items

## Repo layout

```
apps/
  client/      Vite + Three.js game client
  server/      Cloudflare Worker + Durable Objects
packages/
  shared/      protocol, constants
  sim/         deterministic simulation (server authority + client prediction)
  content/     escapes, wildlife, weapons, items, loot (schema-validated)
tools/         bot clients, asset pipeline scripts
supabase/      config + migrations
docs/          game design document
```

## Getting started

Requires Node 24+ (see `.nvmrc`) and pnpm 12.

```sh
pnpm install
pnpm dev          # client at http://localhost:5173, server at http://localhost:8787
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

The client talks to `http://localhost:8787` by default. Set `VITE_SERVER_URL` in `apps/client/.env.local` to point it at a deployed server.

## Assets & credits

Art comes from free, permissively licensed packs (CC0 first, with Quaternius as the style anchor). Every third-party asset is credited in [assets/CREDITS.md](assets/CREDITS.md).
