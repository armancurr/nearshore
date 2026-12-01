# Progress

Phases from [docs/game-plan.md §10](docs/game-plan.md#10-build-plan-fast-phased).

## Phase 0 — Setup ✅

- [x] pnpm monorepo with the §9 structure (`apps/client`, `apps/server`, `packages/{shared,sim,content}`, `tools/`, `supabase/`)
- [x] Vite 8 + TypeScript 7 + Three.js client with a placeholder grey-box scene
- [x] Central palette config (`apps/client/src/theme/palette.ts`)
- [x] `packages/sim`: seeded RNG + match clock/phases (unit-tested)
- [x] `packages/content`: zod schemas, starter items, content hash (unit-tested)
- [x] Wrangler project: edge Worker + SQLite-backed `MatchDO`, dev/staging/prod environments
- [x] Server deployed to dev: https://nearshore-server-dev.armanenv.workers.dev/health
- [x] Client shows server status + protocol/content-hash match check
- [x] CI (GitHub Actions): typecheck, tests, build
- [x] `CLAUDE.md`, `PROGRESS.md`, `LATER.md`, `assets/CREDITS.md`
- [x] Supabase local config (`supabase/config.toml`, guest sign-in enabled)
- [x] Supabase dev project `nearshore-dev` (ap-southeast-1) created, linked, auth config pushed; guest sign-in verified
- [x] GitHub repo: https://github.com/armancurr/nearshore (CI green)

## Phase 1 — Walk the Island

- [ ] Input layer (pointer lock, keyboard, gamepad, action mapping)
- [ ] First-person controller with Rapier (walk, sprint, jump, look)
- [ ] Heightmap terrain, water, fog
- [ ] Instanced vegetation from Stylized Nature MegaKit
- [ ] Day/night cycle on the 30-minute match clock
