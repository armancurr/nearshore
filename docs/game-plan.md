# NEARSHORE — Game Design Document

> *Eight strangers. One dying world. One seat off the globe.*

## 1. Concept

- **Genre:** Multiplayer survival / escape race
- **View:** First-person, realistic-leaning look (as realistic as a web game can be without overloading the hardware)
- **Players:** Up to 8 per match, solo (no teams)
- **Match length:** 30 minutes (may extend later)
- **Win condition:** Be the **only** player to escape the globe.
- **Lose condition:** Still on the globe when the world ends (30:00), or someone else escapes first

## 2. Lore

The globe was a colony world, evacuated in a hurry and now collapsing.
One rescue ship, the **Nearshore**, still orbits it. It has **one empty seat** and leaves the moment someone docks.

Every escape method on the islands is just a way to reach the Nearshore. The first player to dock wins. The ship leaves and the world ends for everyone else.

## 3. The World

- **8 islands**, large, with dense vegetation (jungle, cliffs, caves, lagoons, peaks)
- **One handcrafted island template**, varied per island:
  - Noise-based terrain height changes
  - Random vegetation scatter
  - Trails: rough dirt roads from beach trailheads up to the summit and the other peaks
  - Escape sites placed in **slots** (summit, cliff, lagoon, waterfall, cave, canopy, sinkhole, offshore)
- Ocean between islands; travel by **boat**, which needs **fuel**
- Mood: an ending world, with ash, cracked ground and distant tremors

### 3.1 Art Direction & Consistency

- **One realistic-leaning look for the whole game** (changed from low-poly on 2026-12-02). Terrain is an eroded heightmap with smooth shading and photo-scanned PBR ground textures (sand, grass, forest floor, rock, trail) blended by height; lighting is physically based. Realism is capped by the web budget: it has to run smoothly on a mid-range laptop GPU.
- Every building, prop, vehicle and structure must still look like it belongs to the same world: similar level of detail, shading and proportions. When choosing new packs, prefer the most realistic CC0 option that fits the budget. The Quaternius vegetation stays for now and is checked against the realistic terrain.
- **Buildings and structures** (houses, research labs, stations, silos, bunkers, rigs) come from a **small number of matching packs**, ideally one family per category, so the world reads as one place. See §8 Asset Sourcing.
- **Vegetation may vary per island** (e.g. jungle island vs. rocky island vs. mangrove island), but all vegetation must share the same rendering treatment: same shading model, same wind-sway shader, same LOD and fog behavior, so the islands differ in *species* and not in *look*.
- **Colors come from three swatches** (chosen 2026-12-02): sky `#0B132B #1C2541 #3A506B #5BC0BE`, land `#37353E #44444E #715A5A #D3DAD9`, flora `#F3F4F4 #853953 #612D53 #2C2C2C`, sea `#FFD6E0`. Photo textures are gradient-mapped onto ramps built from them (teal sky, blush-pink sea, mist-grey sand, slate rock, wine and plum foliage). Keep everything changeable centrally:
  - A single `palette` / theme config (sky, fog, water, terrain gradient, foliage tint, ash/emissive accents)
  - Prefer shared materials and tint uniforms over colors baked into each model
  - No hard-coded hex colors in gameplay or scene code

### 3.2 Match Timeline (30 min)

| Time | Phase | What happens |
|---|---|---|
| 0–10 min | **Dawn / Day** | Players land on random islands (several may share one). Explore, scavenge, find guides. |
| 10–20 min | **Dusk / Night** | Low visibility; flashlights reveal you. Predators more active. Sabotage easier. Some clues only visible at night. |
| 20–30 min | **Collapse** | Earthquakes, fires, storms; islands break apart; sea routes get deadlier. |
| 30:00 | **World ends** | Everyone left on the globe loses. |

## 4. Escape Routes (Nearshore Access)

> **Status: provisional.** The list below is the working set and is good enough to build against. The escapes will be made a lot more creative later, so the escape system must be **data-driven** (see §5.6). Adding, removing or reworking an escape should mean editing content definitions, not rewriting engine code.

Each match spawns a **random subset** of these across the 8 islands.

| # | Escape | Location | Key challenge |
|---|---|---|---|
| 1 | **Summit Space Station** | Highest peak | Jungle climb, hyenas; komodo dragons inside the station |
| 2 | **Cliffside Silo** | Vine-covered sea cliff | Restore power from a remote generator to open the blast doors |
| 3 | **Sunken Pod** | Lagoon shipwreck | Dive with limited air, pump out the flooded room |
| 4 | **Waterfall Launcher** | Behind a waterfall | Restore the hydro turbine; the loud charge-up alerts everyone |
| 5 | **Radio Mast** | Hilltop | Fix the antenna, call a drone; defend the landing zone for 3 min |
| 6 | **Sky Tether** | Jungle temple ruin | The climber only works during orbital pass windows (~8 min) |
| 7 | **Canopy Balloon** | Treetop research labs | Gas canisters; fast but fragile |
| 8 | **Sinkhole Airship** | Deep sinkhole | Patch the gas cells, then light the rocket stage at altitude |
| 9 | **Offshore Rig** | Open ocean | Hard boat journey; the shuttle is in good condition |
| 10 | **Command Bunker** | Under the jungle | Can remote-launch or lock **any** rocket on the globe |

## 5. Core Systems

### 5.1 Repairs (the heart of the game)
- Each escape has a **pool of ~20 possible faults**; a few are picked at random each match.
- Players **inspect** an escape to see what's broken *this* match.
- **Guides** (manuals, notes, schematics) are scattered around and explain the repairs.
- Parts are **hard to find but findable**; the game hints at where they might be.

### 5.2 Wildlife

> **Status: growing, not finalized.** Many more species will be added. The wildlife system must be built as a **species registry + reusable behaviors** so a new animal is mostly a content definition (model, stats, behaviors, spawn rules).

**Confirmed so far**
- **Hyenas:** hunt in packs in forests, more aggressive at night
- **Komodo dragons:** lurk in old structures (e.g. the space station)
- **Horses:** **rideable**. Found in open terrain; mount and dismount, faster travel across an island, can be spooked by predators, rider is thrown off when knocked out
- **Vultures:** aerial hunters that **actively hunt players**. Circle overhead, prefer weak / injured / knocked-out / isolated targets, swoop-dive attacks, and their circling gives away a player's position to others

**Planned / candidates (not final)**
- Sea creatures on boat routes, more ground predators, more mountable animals

**Behavior building blocks** (shared by all species)
- Ground locomotion (walk / run / climb slopes) and **flight locomotion** (circle, glide, dive, land)
- Perception: sight cone, hearing (gunshots, launches, sprinting), smell radius
- Moods: idle, roam, flee, stalk, hunt, attack, feed
- Group behaviors: packs (hyenas), flocks (vultures), herds (horses)
- Day/night and collapse-phase modifiers on aggression and spawn rates
- **Mountable** component: seat, controls handoff, stamina, buck-off rules

### 5.3 Player vs Player
- **No permanent kills (for now).** Attacks **knock players out** for a few seconds.
- Knocked-out players can be **looted**.
- **Sabotage:** steal parts, damage repairs, cut power, swap good parts for faulty ones.
- **Visible launches:** smoke, noise and light reveal who's close to escaping.
- Abandoned or failed escapes become **loot** for others.

### 5.4 Items
- Limited **inventory slots**, so carrying means choosing
- **Resources:** fuel, tools, wires, metal, batteries, keycards, gas canisters
- **Weapons:** see §5.7
- **Utility:** flashlight, diving gear, rope, map fragments

### 5.5 Day / Night
- Solar-powered systems only work by day
- Some clues (glowing markers, star maps) only appear at night
- Flashlights help you see but give your position away

### 5.6 Data-Driven Content (applies to everything that will grow)

Escapes, faults, wildlife, weapons, items, loot tables and spawn rules all live as **typed content definitions** in a shared `content/` package, validated with schemas at build time and loaded by both client and server.

- New escape = new definition (site slot, required faults pool, repair steps, launch sequence, hazards)
- New animal = new definition (model, animations, stats, behaviors, spawn rules, mountable?)
- New weapon = new definition (type, damage/knockout values, range, placement rules)
- A content version hash is part of the network handshake, so client and server always agree.

### 5.7 Weapons & Strategic Placement

> **Status: growing.** More weapons will be added. Placement is **rule-based**, not random scatter.

Weapons serve two purposes, and their placement reflects that:

| Purpose | Examples (initial) | Where they spawn |
|---|---|---|
| **Fight wildlife** | Machete, spear, flare gun, harpoon | Near predator territory (hyena dens, komodo lairs), ranger huts, research outposts, boat docks (harpoon) |
| **Knock out players** | Stun baton, tranquilizer, sling | Contested places: near escape sites, on the routes leading to them, in the Command Bunker, at choke points (bridges, cliff paths) |
| **Both** | Club, crowbar (also a repair tool) | Wrecks, abandoned houses, supply caches |

**Placement rules**
- Each weapon definition has **placement tags** (`predator_den`, `escape_approach`, `chokepoint`, `ranger_station`, `dock`, …).
- Islands expose **placement anchors** with matching tags; the match generator places weapons only where tags match, with weighted randomness and minimum spacing.
- Placement must **make sense in the world**: a harpoon on a dock, a flare gun in a ranger hut, a stun baton in a security office, never a random item floating in the jungle.
- Balance guardrails: every island gets at least one anti-wildlife option near its spawn area; strong anti-player weapons are never next to player spawns.

## 6. Tech Stack

### 6.1 Client

- **Rendering:** Three.js + Vite + TypeScript
- **Physics (client):** the kinematic character controller lives in `packages/sim` (heightmap + static cylinders/boxes, §7.4), so client prediction runs exactly the server's code. Rapier was used until Phase 4 and can come back for purely local effects (debris, ragdolls) if needed
- **Input / player controls:** a small custom input layer built on the **Pointer Lock API, keyboard events and the Gamepad API**, with an action-mapping table (`move`, `look`, `jump`, `sprint`, `interact`, `attack`, `mount`, …) so keys are rebindable and gamepad support comes for free.
- **HUD and menus:** HTML/CSS overlay (optionally a light UI library such as Preact) on top of the Three.js canvas.

**Decision: Phaser is not used.** Phaser is a 2D engine with its own renderer, game loop and scene system. Using it only for controls in a first-person 3D game would mean two engines fighting over the frame loop and input, roughly 1 MB of extra bundle, and no real gain: its input system is built around 2D pointers and sprites, while first-person controls need pointer lock and 3D raycasting, which Three.js and the browser already provide. If a 2D mini-game screen is ever needed (e.g. a repair puzzle), Phaser can be reconsidered for that isolated screen only.

### 6.2 Shared code
- **`packages/shared`**: network protocol, message schemas, constants
- **`packages/sim`**: the deterministic, runtime-agnostic game simulation (movement rules, combat, repairs, wildlife AI, match clock). Runs **on the server as the authority** and **on the client for prediction**. It has no DOM, Three.js or Cloudflare dependencies.
- **`packages/content`**: content definitions (§5.6)

### 6.3 Server & Data
- **Game servers:** Cloudflare Workers + **Durable Objects** (one Durable Object per match)
- **Database / Auth:** Supabase (Postgres + Auth)
- **Assets:** Cloudflare R2 + CDN, hashed immutable filenames
- Full design in §7.

### 6.4 Performance
- InstancedMesh for vegetation, fog to hide draw distance, LOD for far objects
- Assets optimized with `gltf-transform` (meshopt / Draco geometry, KTX2 textures)
- Interest management so each client only simulates and renders what's near it

## 7. Server Architecture

**Goal:** an authoritative, cheat-resistant, self-healing match server that survives disconnects, deploys, restarts and database outages, without ever losing a match in progress.

### 7.1 Overview

```
                 ┌───────────────────────── Cloudflare ─────────────────────────┐
 Browser ──HTTPS──▶ Edge Worker (API gateway)                                    │
   │             │   • auth (Supabase JWT via JWKS)  • rate limits  • routing    │
   │             │          │                     │                              │
   │             │          ▼                     ▼                              │
   │             │  Matchmaker DO (per region) ─▶ Match DO (one per match)       │
   └──WebSocket──┼─────────────────────────────▶  • authoritative sim @ 20 Hz    │
                 │                                • SQLite checkpoints           │
                 │                                       │ events / results      │
                 │                                       ▼                       │
                 │                             Cloudflare Queue ─▶ Consumer Wkr ─┼──▶ Supabase Postgres
                 │                                  (retries + DLQ)              │    (profiles, history, stats)
                 │  R2 + CDN: game assets (GLB, textures, audio)                 │
                 └───────────────────────────────────────────────────────────────┘
```

### 7.2 Components

| Component | Responsibility | State |
|---|---|---|
| **Edge Worker** (stateless) | Entry point for HTTP and WebSocket upgrades. Verifies the Supabase JWT, applies rate limits, checks client & protocol version, routes to the right Durable Object. | None |
| **Matchmaker DO** (one per region, shardable) | Queues players, forms lobbies of up to 8, creates a Match DO with a region `locationHint`, issues **signed match tickets**. | Queue + open lobbies (SQLite) |
| **Match DO** (one per match) | Runs the authoritative simulation, owns the WebSockets for its 8 players, checkpoints state, emits events. Single-threaded, so there are no race conditions on match state. | Live state in memory + checkpoints in SQLite storage |
| **Queue + Consumer Worker** | Delivers match results, stats and telemetry to Supabase with retries, idempotency and a dead-letter queue. | Queue |
| **Supabase** | Auth (incl. anonymous/guest sign-in), player profiles, match history, stats, later cosmetics and progression. **Never on the real-time path.** | Postgres with RLS |
| **R2** | Static game assets behind the CDN. | Objects |

### 7.3 Match lifecycle

1. Client signs in with Supabase (or as a guest) and gets a JWT.
2. Client calls `POST /matchmaking/join`. The Edge Worker verifies the JWT **locally** using Supabase's public JWKS (asymmetric signing keys; JWKS cached in memory and KV), so no Supabase round trip is needed per request.
3. The Matchmaker groups players, picks a region and creates a Match DO with `idFromName(matchId, { locationHint })`.
4. Each player gets a **match ticket**: a short-lived token signed by the server (matchId, userId, seat, expiry).
5. Client opens a WebSocket to `/match/:id` with the ticket; the Match DO validates it and binds the socket to a seat.
6. Handshake: protocol version + content hash. Mismatch means a clean "please refresh" error, never undefined behavior.
7. Match runs (§7.4). Result is written to storage **first**, then pushed to the Queue.
8. After the end screen, the Match DO stays around for a short grace window for late reconnects and the replay log, then deletes its storage.

### 7.4 Real-time simulation

- **Authoritative server.** Clients send **inputs only** (sequence-numbered movement and action intents). The server decides positions, hits, pickups, repairs and launches.
- **Tick rate:** simulation at 20 Hz; snapshots to clients at 10–20 Hz.
- **Client prediction + reconciliation** for the local player (using the same `packages/sim` code); **interpolation** (~100 ms buffer) for remote players and animals.
- **Lag compensation** for melee and ranged hits: the server rewinds positions by the attacker's latency, capped (~200 ms).
- **Interest management:** clients only receive entities near them or relevant to them (same island, audible launches, global events). This saves bandwidth and also hides information from cheaters.
- **Binary protocol:** compact, versioned binary messages with delta-compressed snapshots, not JSON.
- **Server-side physics stays light:** heightmap terrain + simple static colliders + kinematic capsules. No full rigid-body simulation on the server.
- **Wildlife AI runs on the server** but only for animals near players; distant animals sleep or move on coarse "off-screen" rules.
- **Clock sync:** NTP-style ping exchange so every client shows the same match clock; the server clock is the only truth.
- **Seeded randomness:** one match seed drives island generation, loot, weapon placement and fault selection. Clients get the seed for terrain/vegetation, but **hidden information** (which faults are picked, what is in a crate) is only revealed when the player earns it.

### 7.5 Robustness & failure handling

| Failure | What happens |
|---|---|
| **Player connection drops** | Client auto-reconnects with exponential backoff + jitter using its ticket. The avatar stays in the world (vulnerable) for a grace period (~60 s). On reconnect the server sends a full snapshot, then resumes deltas. |
| **Match DO restarts** (deploy, runtime update, eviction, crash) | The Match DO **checkpoints** full match state to its SQLite storage every few seconds and on every important event (repair done, item picked up, launch started). On restart it restores from the latest checkpoint, clients reconnect automatically, and the match clock continues from the stored server time. |
| **Code deploys during matches** | Cloudflare now defers Durable Object code updates for up to 5 minutes, but a 30-minute match can still be interrupted, so the checkpoint + reconnect path above is required, not optional. Deploys are scheduled for low traffic, and protocol versions stay backward-compatible for at least one release. |
| **Tick loop stalls** | The match loop runs on a timer while the match is active; a DO **alarm** acts as a watchdog and restarts the loop if ticks stop. |
| **Supabase down or slow** | Matches keep running. JWT verification uses the cached JWKS. Results sit in the Queue and retry until Supabase is back. Profiles/stats reads degrade gracefully. |
| **Queue consumer fails** | Automatic retries with backoff; after max retries, messages go to a dead-letter queue for inspection and replay. |
| **Duplicate result writes** | All writes are **idempotent**: `match_id` (and `match_id + user_id`) are unique keys, so retries can't double-count. |
| **Matchmaker overloaded** | Matchmakers are sharded per region (and further by hash if needed); the Edge Worker routes by region. |
| **Bad client / flood** | Per-connection rate limits on messages, max message size, schema validation on every message, input sequence checks; offenders get disconnected. |
| **Sim too heavy for a DO** | The simulation lives in a runtime-agnostic package, so a match can be moved to a dedicated container host (e.g. Cloudflare Containers or a VPS) **without changing the client or protocol**. Load tests in Phase 4 decide whether this is needed. |

### 7.6 Security & anti-cheat

- Never trust the client: server validates movement speed, interaction distance, line of sight, cooldowns, inventory ownership and repair prerequisites.
- Hidden information never leaves the server until the player is allowed to know it (interest management + fault reveal rules).
- Supabase **Row Level Security** on every table; the client only gets the anon/publishable key. The service/secret key exists only in Worker secrets.
- Match tickets are short-lived, single-match, single-seat, signed with a server-only secret.
- Separate **dev / staging / prod** environments (separate Wrangler environments and separate Supabase projects).
- Optional: Cloudflare Turnstile on account creation and matchmaking to block bots.

### 7.7 Data model (Supabase, first pass)

| Table | Purpose |
|---|---|
| `profiles` | user id, display name, created_at, settings |
| `matches` | match_id (PK), region, seed, content hash, started_at, ended_at, winner_id, escape_used, end_reason |
| `match_players` | (match_id, user_id) PK, spawn island, placement, knockouts dealt/taken, escape progress |
| `player_stats` | aggregated wins, matches, escapes by type, updated by the consumer |
| `match_events` (optional) | compact event log for timelines/replays; can move to R2 if large |

Schema changes go through versioned migrations in `supabase/migrations/`.

### 7.8 Observability & testing

- Structured logs (Workers Logs) with `matchId`, `userId`, `tick` on every line.
- Metrics via Workers Analytics Engine: tick duration, players per match, reconnects, message rates, checkpoint time, queue lag.
- Error tracking (e.g. Sentry) on client and Workers.
- **Headless bot clients** that join real matches, used for load tests (many concurrent matches) and chaos tests (kill connections, force DO restarts mid-match, take Supabase offline).
- `packages/sim` is pure TypeScript, so it gets unit tests and deterministic replay tests (same seed + inputs = same result).

## 8. Asset Sourcing

**Rule: research before building.** Characters, animals, trees, rocks, buildings, vehicles and any other complex element must first be searched for as **free, permissively licensed** assets. Only create something from scratch if nothing suitable exists, or for simple pieces (terrain, water, grey-box blockouts).

**Process**
1. Search the preferred sources below (CC0 first).
2. Check the license on the asset's own page and record it in `assets/CREDITS.md` (source, author, license, URL).
3. Check style consistency against the existing set and the realistic terrain (detail level, shading, proportions) before adding it.
4. Convert to optimized GLB with `gltf-transform` and store it in R2 / `public/assets`.

**Preferred sources (in order)**
1. **Poly Haven**, **ambientCG** (CC0): PBR ground and material textures (terrain layers)
1. **Quaternius** (CC0, glTF available): current model source (stylized; reassess against the realistic terrain)
2. **KayKit / Kay Lousberg** (CC0)
3. **Kenney** (CC0)
4. **Poly Pizza** (filter by CC0 / CC-BY, GLB)
5. **OpenGameArt**, **Sketchfab** (downloadable, CC0 / CC-BY only), itch.io free packs; check every license

**Initial candidates (verify license and style on download)**

| Need | Candidate | License |
|---|---|---|
| Trees, plants, vegetation | Quaternius **Stylized Nature MegaKit** (110+ models, glTF) | CC0 |
| Rocks, boulders, pebbles | **Poly Haven** photoscanned rock models (`tools/assets/build-rocks.ts`) | CC0 |
| Houses, huts, village buildings | Quaternius **Medieval Village MegaKit** (300+ modular, grid-snapping pieces); KayKit packs as backup | CC0 |
| Stations, labs, bunkers, sci-fi interiors | Quaternius **Modular Sci-Fi MegaKit** (270+ models, glTF), **Sci-Fi Essentials Kit** | CC0 |
| Horses and farm animals | Quaternius **LowPoly Animated Animals** (includes animations: idle, walk, run, jump, death) | CC0 |
| Players / characters | Quaternius character packs + **Universal Animation Library** | CC0 (confirm) |
| Hyena, komodo dragon, vulture | No confirmed free CC0 source yet; search Poly Pizza and Sketchfab next. Fallbacks: adapt a Quaternius base animal (e.g. dog/wolf → hyena), or a low-cost paid model if nothing fits. | TBD |

Mixing packs from different creators is a consistency risk. Anything new is checked side by side against the terrain and the existing models before it goes in.

## 9. Repo Structure

```
nearshore/
  apps/
    client/          # Vite + Three.js game client
    server/          # Cloudflare Workers + Durable Objects (wrangler)
  packages/
    shared/          # protocol, message schemas, constants
    sim/             # deterministic simulation (server authority + client prediction)
    content/         # escapes, faults, wildlife, weapons, items, loot, placement rules
  tools/
    bots/            # headless bot clients for load / chaos tests
    assets/          # gltf-transform scripts
  supabase/
    migrations/
  assets/CREDITS.md
  docs/
```

## 10. Build Plan (fast, phased)

**Rules for speed**
- Every phase ends with something **playable**.
- Grey boxes and placeholder art until the Polish phase (Phase 14), **but** placeholder art should already come from the chosen free packs wherever possible, so swapping in final art is cheap.
- One feature per Claude Code session; play-test after each.
- New ideas go into `LATER.md`, not into the current phase.
- Commit to git after every working feature.

### Phase 0 — Setup (1 day)
- Monorepo (pnpm workspaces) with the structure in §9, Vite + TS + Three.js, `CLAUDE.md`, `PROGRESS.md`, `LATER.md`
- Wrangler project for the server, Supabase project (dev), CI running type-checks and tests
- Central `palette` config (§3.1), even if it only holds placeholder colors
- **Done when:** a blank scene runs in the browser and the server deploys to a dev environment

### Phase 1 — Walk the Island (1–2 weeks)
- Input layer (pointer lock, keyboard, gamepad, action mapping) and first-person controller (walk, sprint, jump, look), Rapier physics
- One island: eroded heightmap terrain with PBR ground textures, trails from the beach to the peaks, sea shader (swell, shore foam, depth color), instanced vegetation (Stylized Nature MegaKit, Poly Haven rock scans, procedural grass), fog
- Day/night cycle on a 30-minute match clock
- **Done when:** you can explore a dense island from dawn to night

### Phase 2 — Scavenge (1 week)
- Interact (E), pickups, slot-based inventory, HUD
- Crates and wrecks with random loot tables (content definitions)
- Readable guide notes
- **Done when:** you can find, carry and drop parts

### Phase 3 — First Escape: Summit Space Station (2 weeks) ⭐
- The escape site, inspect UI, 3–5 random faults from a small pool
- Repair actions (part + tool + time), quick vs proper fix
- Launch sequence, win screen, lose at 30:00
- Escape built as a **content definition** from day one
- **Done when:** a complete solo match, start to win or lose, **and it's fun**

### Phase 4 — Multiplayer foundation ✅ (rest parked until Phase 12)
- Move game rules into `packages/sim`; Match DO runs them authoritatively
- Synced movement and match clock; prediction + interpolation
- Checkpointing + reconnect from day one
- **Done:** two players move on one island, server-authoritative, and a forced server restart mid-match doesn't lose the match. The rest of multiplayer is parked (Phase 12) so the world gets built first.

> **Re-plan (2026-12-02): world first, multiplayer later.** The game is built and play-tested **solo** until the world is rich: the map, the escapes, the Nearshore, the world itself, then weather, wildlife and vehicles. Solo is the default; `?match=` stays as a dev toy. Every new rule still goes into `packages/sim` as pure, deterministic code (seeded, no DOM), so the server can run it when multiplayer resumes.

### Phase 5 — The Archipelago
- Island generator: the one template plus noise per island; 8 islands around a shared sea, with escape slots and **placement anchors**
- Per-island vegetation sets with the shared rendering treatment (§3.1)
- Streaming/LOD so the whole archipelago runs in a browser; a map view
- Getting between islands by swimming until boats arrive (Phase 11)
- **Done when:** you can explore all 8 islands, each recognisably different

### Phase 6 — Escape Routes
- More escapes as content definitions in their site slots: Radio Mast → Cliffside Silo → Sunken Pod → Canopy Balloon → others; reinvent them more creatively as the design matures (§4)
- Each match spawns a random subset across the islands; grow each fault pool toward ~20
- **Done when:** a solo match offers several different escapes, each with its own repair and launch

### Phase 7 — The Nearshore
- The rescue ship (§2) as a real thing: visible in the sky, crossing on its orbit
- Every escape ends by reaching and docking with it (the final step after the launch)
- **Done when:** escaping means visibly flying up to the Nearshore and docking

### Phase 8 — The World
- Structures to explore (research outposts, ranger huts, docks, bunkers), caves and lagoons
- Crates and wrecks with random loot tables (content definitions); readable guide notes and hints toward parts (§5.1)
- **Done when:** scavenging is about places worth exploring, not items lying on trails

### Phase 9 — Weather & Collapse
- Weather system: rain, wind, fog, storms, affecting visibility, sound and the sea
- The collapse phase ramps up: earthquakes, fires, islands breaking apart, deadlier sea routes (§3.2)
- **Done when:** the last ten minutes feel like the world is ending

### Phase 10 — Wildlife
- Species registry + behavior building blocks (§5.2)
- Hyena packs (roam, hunt, flee), komodos in structures, vultures (flight, circling, hunting weak players)
- Weapons with **rule-based strategic placement** (§5.7)
- **Done when:** the island feels hostile with no other players

### Phase 11 — Vehicles
- Boats, fuel, sea hazards
- **Rideable horses** (mount/dismount, rider controls, buck-off on knockout)
- **Done when:** parts spread across islands force risky trips by boat

### Phase 12 — Multiplayer
- Edge Worker auth (Supabase guest + account), match tickets, Matchmaker DO
- 2 players, then 8: synced items, escape states, wildlife, weather and vehicles; first escape ends the match for all
- Binary delta-compressed snapshots, interest management, lag compensation
- Random spawns; knockout, looting, sabotage
- Results pipeline: Queue → consumer → Supabase
- Bot clients + load test + chaos test (forced DO restart mid-match)
- **Done when:** 8 players race for one escape online, and a forced server restart mid-match doesn't lose the match

### Phase 13 — More Content (ongoing)
- New escapes, wildlife, weapons and vehicles as content definitions

### Phase 14 — Polish
- Final art pass (consistency check across all packs), final color palette, sound, VFX, menus, lobby
- Match log and timeline screen
- Performance pass

## 11. Open Questions
- Allow permanent player kills later, or keep knockouts only?
- Match length: keep 30 min or extend toward 60?
- Final color palette and sky/water look
- Which escape subset spawns per match (fixed count? weighted?)
- Full wildlife roster: which animals beyond hyenas, komodos, horses and vultures?
- Full weapon list and balance between anti-wildlife and anti-player weapons
- Can other animals besides horses be ridden (or tamed)?
- Regions to launch in first (decides Matchmaker sharding and `locationHint`s)
- Free hyena / komodo / vulture models: found, adapted, or bought?
