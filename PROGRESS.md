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

## Phase 1 — Walk the Island ✅

- [x] Input layer (pointer lock, keyboard, gamepad, action mapping) — `apps/client/src/input/`
- [x] First-person controller (walk, sprint, jump, look, swim; Rapier at first, the shared sim controller since Phase 4) — movement rules in `sim/movement.ts`
- [x] Heightmap terrain (seeded, deterministic `sim/terrain.ts`), water, fog, tree/rock colliders
- [x] Realistic terrain pass (art direction changed from low-poly): hydraulic erosion (`sim/erosion.ts`), 1 m heightmap, chunked smooth-shaded mesh with a height-blended splat shader over CC0 photo textures (sand, grass, forest floor, triplanar rock, trail) — `client/world/terrain.ts`, textures built by `tools/assets/build-terrain.ts`
- [x] Trails: rough dirt roads from beach trailheads to the summit and other peaks, planned with heading-aware A* (switchbacks, grade limits), cut in as a level tread with graded banks — `sim/trails.ts`; vegetation keeps clear via `trailClearance`; players spawn at a trailhead
- [x] Natural hills: softer base shape, lighter hydraulic erosion plus thermal (talus) erosion so nothing is steeper than ~35–40° (no spires or knife-edge ridges); triplanar rock weighted by the true face normal (no streaks)
- [x] Realistic grass: procedural instanced blade tufts (`client/world/grass.ts`, palette-driven colors, wind) replace the stylized grass clumps; scatter `clumping` grows grass in drifts and trees in groves
- [x] Photoscanned rocks: CC0 Poly Haven rock scans, split, simplified (~1.4k tris; 160-tri pebbles) and normalized by `tools/assets/build-rocks.ts` into `rocks.glb`; replace the stylized boulders and pebbles; mushrooms removed
- [x] Sea shader (`client/world/water.ts`): Gerstner swell on a camera-following polar grid, scrolling generated ripple normals, Fresnel sky reflection, sun/moon glint, crest scattering, and depth from the heightmap for clear shallows, deep-water color and shore foam
- [x] World palette: 4-color swatches for sky, land and flora plus a blush-pink sea in `theme/palette.ts`; photo textures (terrain, rocks, foliage) are gradient-mapped onto swatch ramps (`client/world/recolor.ts`), procedural clouds in the sky dome
- [x] Instanced vegetation from Stylized Nature MegaKit — `content` vegetation set + `sim/scatter.ts`, streamed by distance with shared wind/fade treatment and near-only shadow proxies
- [x] Day/night cycle on the 30-minute match clock — `sim/day-night.ts` (dawn → day → dusk/night → collapse), sky dome with sun, moon and stars

## Phase 2 — Scavenge

- [x] Interact (E), pickups, slot-based inventory, HUD: 5-slot hotbar (big items take 2), pick up with E, drop with G, 1–5 / wheel / D-pad to select; rules in `sim/inventory.ts` + `sim/pickups.ts` (aim targeting, drop position, deterministic loose items along trails); items are content definitions with Poly Haven prop scans (`props.glb`, `tools/assets/build-props.ts`) or procedural props, gradient-mapped per item; held item drawn in its own pass (`client/player/viewmodel.ts`); hotbar icons rendered from the models
- [x] Crates and wrecks with random loot tables (content definitions) — done in Phase 8
- [ ] Readable guide notes — moved to Phase 8; inspect shows what each repair needs meanwhile

## Phase 3 — First Escape: Summit Space Station ✅

- [x] The escape site, inspect UI, 3–5 random faults from a small pool: escapes are content definitions (`content/defs/escapes.ts`: site slot, fault pool with symptom, location and repair needs); `sim/escapes.ts` rolls this match's faults from the seed; a level pad is cut into the summit (`terrain.sites.summit`); grey-box station (`client/world/station.ts`: launch platform, rocket, lattice service tower, control hut with a lit console, Poly Haven barrels/crates/generator) with colliders; E at the console inspects; the fault panel (Tab) lists each fault's symptom, location, parts/tool (green when carried) and time; objective line top left; items and the console share one interaction system (`client/player/interact.ts`)
- [x] Repair actions (part + tool + time): each fault names a repair spot on the site (`spot` in content); the station builder places them (power rack, console, cable tray, lift gate, umbilical winch, fuel port, pressure valve, engine bay) with status lamps (dark → pulsing when broken after inspection → teal when fixed); hold E with the parts and tool carried, progress is kept if you stop, parts are used up and tools kept — rules in `sim/escapes.ts` (`repairStep`, `missingForRepair`) + `sim/inventory.ts` (`removeItems`). Quick vs proper fix dropped for now (2026-12-02: "a fix is a fix"); idea kept in LATER.md
- [x] Launch sequence, win screen, lose at 30:00: with every fault fixed the lift gate boards the rocket (`launch` in the escape definition: spot, prompt, 10 s countdown); the camera moves to the pad, the engine lights at T−3, smoke rolls off the pad, the rocket climbs (`client/escape/launch-view.ts`); escape when the countdown ends before 30:00, lose at 30:00 even mid-countdown (`sim` `matchOutcome`); result screen with time, faults repaired, island seed, "New island" / "Same island again"

## Phase 4 — Multiplayer foundation ✅ (rest parked → Phase 12)

Re-plan 2026-12-02: build the world solo first (map, escapes, the Nearshore, world, weather, wildlife, vehicles), multiplayer after. See [game-plan §10](docs/game-plan.md#10-build-plan-fast-phased).

- [x] Netcode foundation: game rules the server needs moved into `packages/sim` — kinematic character controller (`sim/character.ts`: capsule on the heightmap, trunks and station boxes via a grid-bucketed `sim/collision.ts`, step-up, slope limit, swim), the match world (`sim/match-world.ts`: vegetation solids, trailhead clearings, per-seat spawns) and the station layout (`sim/summit-station.ts`: colliders and repair spots, drawn by the client around it). Rapier removed from the client. `MatchRoom` (`sim/room.ts`) runs seats, input queues with a per-tick budget (no speed-hacking by flooding inputs), 60 Hz steps on a 20 Hz tick and snapshots. `MatchDO` hosts it over hibernatable WebSockets: handshake with protocol + content hash, seed and match start stored, players checkpointed every 2 s and on join, watchdog alarm, cleanup after the match. Client (`net/`): clock sync from pings, prediction + reconciliation (smoothed corrections), remote players interpolated 100 ms back, grey-box avatars, auto-reconnect with backoff + jitter, seat reclaimed by tab id. Messages are JSON behind `encode/parse` in `shared/messages.ts` (validated, size-capped); `PROTOCOL_VERSION` 2. Dev join: `?match=<name>&name=<you>` against `pnpm dev`. Play-tested: 2 clients see each other move (0 mm drift once settled), reload reclaims the seat and spot, and a hard server kill mid-match resumes the same match (seed, clock, positions) with clients reconnecting on their own. Items and the escape are still local per player

## Phase 5 — The Archipelago

- [x] Island generator: template + noise per island; **4 islands for now** (Ashpeak, Harrow Ridge, Glasswater, Gullcliff) around a shared sea, each with its own size and character; escape slots: summit (every island), sea cliff, lagoon (basin + channel to the sea), canopy clearing; trails branch to every slot
- [x] Realistic flora: EZ-Tree trees and bushes (3 LODs, generated offline), Poly Haven plant scans for the forest floor, GPU grass field (blades from a shared ground atlas, wind, two rings)
- [ ] Per-island vegetation sets (every island uses `jungle` for now)
- [x] LOD for the whole archipelago (3 terrain levels per chunk with skirts, far-canopy crowns past the tree draw distance, islands out of range skip vegetation streaming, longer daytime fog so the other islands are visible); map view (M)
- [x] Swimming between islands (~200 m channels; boats come with the marinas)
- [x] Marina + old motorboat on every island (wooden pier on a beach by a trailhead, out to water deep enough to moor; drive with W/S/A/D and a chase camera, run aground in the shallows; solo only until boats go online)
- [x] Ashpeak rebuilt as the one island in play (2026-12-03): 1 km across, a ~250 m massif of five sheer cliff tiers (`sim/massif.ts`, raised after erosion so the faces stay steeper than the 50° walk limit). Three paths leave the beach from three sides, each crosses the forest and climbs the Wall on its own ledge; they meet on the Shelf's ring road, and the main path spirals on (two-plus turns round the mountain, a ledge up each face, a short walk along each bench) to the summit pad. Off the paths the mountain can't be climbed (flood-fill test with the character's slope rule); jumping at a cliff no longer climbs it either. Harrow Ridge, Glasswater and Gullcliff are parked (`PARKED_ISLANDS`, moved out past the bigger Ashpeak)
- [x] Ashpeak reshaped as a natural escarpment massif (2026-12-03): the stacked tiers gave way to an eroded mountain (shaped before erosion, so rain cuts its gullies and spurs) girdled by two continuous cliff bands, the Wall and the summit cliffs, with buttresses, gullies, rock beds, wavering heights and scree at their feet, plus a few broken outcrops on the slopes. The beach paths climb the Wall on ledges and join the main path above it; the main path climbs the summit cliffs on a long ledge to the plateau. Vegetation runs all the way up (trees, bushes, ferns, undergrowth to the plateau, about 5k trees), and only unwalkable ground (past ~45°) renders as rock, so the bare rock you see is exactly the cliffs you can't climb. Off-path flood fill tops out at the Wall's foot (~80 m) on every seed tried

## Phase 6 — Escape Routes

- [x] Radio Mast: guyed mast on a hilltop; call a drone, then hold the landing zone for 2 minutes (`hold` launch)
- [x] Cliffside Silo: blast doors swing open on the cliff top and the rocket climbs out of the shaft
- [x] Sunken Pod: a wreck in the lagoon with a boardwalk to the shore; the pod blows out of the flooded hold
- [x] Canopy Balloon: a treetop lab on stilts; the envelope fills once it's fixed and rises out of the clearing
- [x] Random subset of escapes per match across the islands (3 of 5, seeded; `?escapes=all` places every one)
- [ ] Fault pools growing toward ~20 (7–8 each now)

## Phase 7 — The Nearshore

- [x] The rescue ship in the sky: a 300 m ship on a seeded loop through every island at ~620 m, on the map (M) too
- [x] Every escape ends by flying up to it and docking (a cut to the ship's belly bay after the liftoff shot)

## Phase 8 — The World

- [x] Structures: ranger huts (timber cabin, porch, gable roof, chimney), outposts (two shipping containers under an awning, a radio mast) and concrete bunkers (sandbags, gun slits); seeded per island in `sim/places.ts`, off the trails on level-ish ground, door facing the trail, a plinth into the slope and steps that follow the ground down to it; colliders join the match world, trees are cleared round them; a soft fill light follows the player indoors
- [x] Caves: rock shelters (one per island at most), backed into a slope and opening downhill: Poly Haven rock faces for walls, a slab roof with headroom checked against the floor, boulders heaped on the flanks and roof, a ring of stones round a dead fire; a crate and floor loot (`rock_shelter` table). Rocks are pieces in the sim layout (colliders) drawn from rocks.glb with the rock palette ramp
- [x] Lagoons dressed: boulder clusters round each lagoon's waterline, some standing in the shallows (big ones solid), and driftwood (Poly Haven dead_tree_trunk_02) washed up on the lagoon shore and along every island's beaches (`sim/shore.ts`, kept off the wreck, piers, places and trailheads)
- [ ] Docks beyond the marinas
- [x] Crates with random loot tables: items only lie in deliberate places now (shelves, tables, benches, crates), no trail scatter. Loot tables are content (`content/defs/loot.ts`: chance, rolls, weighted entries); `distributeLoot` puts every part this match's repairs need (plus a spare) and two of each tool on spots first, then rolls each spot's table; tools and the crowbar never go in a locked crate. Crates open with E; military crates are locked and take a crowbar (hold E)
- [ ] Readable guide notes and part hints (moved from Phase 2)

## Phase 9 — Weather & Collapse

- [x] Weather (2026-12-02: rain and storms, fog banks, clear/overcast; escalating with light effects): a seeded forecast in `sim/weather.ts` (keys every 2.5 min: often a dawn fog bank, clouds building, showers, a mid-match fog bank, then a storm from ~20 min with one lull). The sky darkens toward a storm key, clouds close in and hide the sun and moon, fog pulls in, rain streaks fall round the camera (not indoors), lightning strikes are seeded per half-second slot (bolts and a sky flash), the sea swell grows and boats lose top speed, the Nearshore fades into the murk, the HUD names the weather. Lightning holds the countdown of launches with `weatherHold` (Radio Mast pickup, Canopy Balloon) until it eases (`liftoffAtMs`)
- [ ] Collapse events ramping up (earthquakes, fires, islands breaking apart)

## World polish pass (2026-12-02)

Focus: performance, realism, looks. Switched off for now in `WORLD_FEATURES` (not deleted): escapes, the Nearshore ship, buildings (and so their loot), rock shelters, motorboats, dirt bikes. Jet skis stay.

- [x] Glass no longer renders the scene twice (forest views ~2× faster); shaders, textures and geometry warmed up while loading
- [x] Wide sand beaches round every island (~45 m of gently rising sand before the land climbs)
- [x] Deep, dark blue sea
- [x] Sprint much faster (7.5 → 13 m/s)
- [x] Driftwood rests on the ground along its whole length
- [x] Rendering fixes (2026-12-02): terrain LOD chunks switch back to full detail up close (the LOD hysteresis was 20 instead of a fraction, so a chunk once seen from afar stayed coarse: holes in the ground and grass hanging in the air), skirts on every level sized from the measured edge gap; grass sits on the drawn triangles instead of a bilinear blend; trees and boulders draw out to the fog line with their lightest LOD (the far blob canopy is gone), vegetation is frustum-culled; leaf cut-outs keep their body at distance (mip-scaled alpha test); the sea is mixed from the sky swatches (petrol slate, glacial teal) instead of a saturated blue
- [x] Title screen (2026-12-03): the loading and start screen is just the name top left, one status line under it, and the server (and players in the match, online) bottom left; controls and build hashes are gone (hashes in the server status tooltip). Before the first click the camera circles the main island from 170 m up under a clear morning sky, the solo clock waits, and the HUD stays hidden; on start it flies down into the player's eyes in 1.6 s while the forecast and real time of day ease back in. Pause is the same screen, dimmed. No unstyled flash on load: the page stays hidden until main.ts has applied the palette

## Players (2026-12-03)

- [x] Realistic player bodies: Microsoft Rocketbox characters (MIT), one per seat, with Rocketbox idle, walk, jog and sprint clips. The clips are retargeted in Blender (`tools/assets/build-avatars.ts`) and blended by speed in step (`world/characters.ts`). Online players are these characters. Solo, player 2 walks and jogs the path by your spawn (`world/companion.ts`). V toggles an over-the-shoulder view of your own body

## Phase 10 — Wildlife

- [ ] Species registry + behavior building blocks
- [ ] Hyenas, komodos, vultures
- [ ] Weapons with rule-based placement

## Phase 11 — Vehicles

- [x] Jet skis and dirt bikes (2026-12-02): every marina also moors a jet ski (across the pier from the old motorboat, or off the end), and every island parks a weathered dirt bike beside the beach trailhead nearest its pier (`sim/bike.ts` `parkBike`). The jet ski is a second `Hull` on the boat physics (`JET_SKI`: quicker, faster, tighter, shallower); the bike is its own kinematic controller (`stepBike`: bicycle steering that tightens when slow, hills slow it climbing and speed it down, slides along trunks and walls, stops at ground over 36° and water over 0.6 m, leaves the ground over crests, paddle-turns when stopped). One `createVehicles` drives them all on the client, with a grey-box rider on whatever you drive and a chase camera per kind
- [ ] Boats need fuel; sea hazards
- [x] Rideable horses (2026-12-03): four draft horses on Ashpeak, one grazing beside each beach path a little way up from the beach and one on the summit plateau (`sim/horse.ts` `placeHorses`, seeded, on level ground off the path). E mounts (bareback), W canters and sprint gallops, A/D turn (tight at a walk, wide at a gallop), and E gets down on the left. A horse slides along trunks and wades the shallows. It stops short of anything steeper than a person can climb, so horses never open a way up the cliffs (`stepHorse`, unit-tested). The model is a CC-BY photo-textured draft horse re-rigged in Blender with four real legs and authored gaits: idle, walk, trot, canter and gallop (`tools/assets/build-horses.ts`). The client picks the gait from the pace, the rider is your own character sitting astride, and the chase camera follows. Solo only for now, like the other vehicles

## Phase 12 — Multiplayer (parked from Phase 4)

- [ ] Edge Worker auth (Supabase JWT via JWKS), match tickets, Matchmaker DO
- [ ] Server-side items, inventories, escapes, wildlife, weather, vehicles; first escape ends the match for all
- [ ] Binary, delta-compressed snapshots; interest management; lag compensation
- [ ] Knockout, looting, sabotage
- [ ] Results pipeline: Queue → consumer → Supabase
- [ ] Bot clients + load test + chaos test (forced DO restart mid-match)

## Engineering and rendering audit

Local play now uses one browser origin for the client, health and dev match sockets. Graphics presets tune Retina resolution, shadows, terrain filtering and grass density. F3 reports frame percentiles, CPU/GPU timings and renderer counters. See [the engineering audit](docs/engineering-audit.md) for the runtime map, asset assessment and SHA-256 source snapshot workflow.

The Ultra pass adds 2K terrain scans, reflected shoreline water, finer grass blades and sharper model textures. Shared character movement adds wading drag, damped buoyancy, and controlled exits onto beaches.

The coast and atmosphere pass adds shared wave run-up, wet-sand response, shoreline debris and scrub, a higher-detail Ultra rocks and driftwood pack, wind-driven leaf and cloud variation, sun and moon shafts, and extended clear-weather draw distance.

The next coastal pass adds smaller, grouped beach wash, one shared animated waterline for swimming fog and shading, bounded footprints and wakes, dune grass tufts, close-range rock and gravel relief, species-specific leaf palettes, and steadier distant shadows. Motorboats return with railings, fenders and a clothed coastal rider.

The in-game clock and weather sit in the upper right and the five-slot hotbar stays centered at the bottom. A small ambient bird flock appears in fair daylight. Water filters distant waves and reflections to reduce shimmer while moving, while grass keeps its density and skips tiles outside the camera view.

The settings gear (bottom right of the title and pause screens, or F2) offers three presets. High keeps the Ultra look, Medium uses lighter rendering, and Low drops dynamic shadows and cuts terrain, grass and water workload. The browser remembers the choice, and the panel explains when applying it restarts the current run.

High uses earlier distant LODs and a shorter view and shadow range. Each camera receives its own visible vegetation, and the ocean pass stops when the water leaves the view. The renderer explicitly outputs sRGB.

Production solo loads can reuse generated terrain and trail data from IndexedDB. The cache retains two seeded worlds, automatically invalidates changed generator code, and falls back to generation if browser storage is unavailable.

Merged into the title-screen branch (2026-12-03), keeping the rendering and performance work but the original palette: sky, light, fog, terrain, plants, grass and sea colors are the swatch-derived ones again (the Ultra pass's daylight greens and sands are gone), the new oak/ash/aspen leaf ramps and per-leaf tints are plum/wine variations, and recoloring is a pure gradient map again (no share of the photo's own color on terrain, foliage or scans). The Ultra water tuning (reflection tint, fog, clarity) stays. The opening is the aerial title orbit above; the coast photo, centered card and Play button are gone, the settings dialog stays.

Grass tiles entirely over water or bare ground are skipped before GPU submission using the same atlas density as the blade shader. Visible grass retains its existing placement and detail at every preset.

The loading screen starts from a small entry chunk. Scene code and Three.js load as separate, cacheable chunks. Local dev benchmark views hold the camera and weather steady for same-seed preset comparisons.
