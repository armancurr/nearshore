# Nearshore engineering and graphics audit

## Repository map

```text
nearshore/
├── apps/
│   ├── client/                 Vite build, HTML entry point, DOM and canvas
│   │   ├── public/assets/      Shipped terrain WebP and GLB libraries
│   │   └── src/
│   │       ├── main.ts         Startup, health check and theme
│   │       ├── game.ts         Scene composition and frame orchestration
│   │       ├── escape/         Client escape interactions and launch views
│   │       ├── hud/            HUD and map
│   │       ├── input/          Keyboard, pointer lock and gamepad
│   │       ├── net/            WebSocket session, prediction and interpolation
│   │       ├── player/         Controller, interactions, scavenging and viewmodel
│   │       ├── render/         Graphics presets, frame telemetry and warmup
│   │       ├── theme/          Central palette
│   │       └── world/          Terrain, grass, water, sky, foliage, structures and props
│   └── server/                 Wrangler config, Worker routes and MatchDO
├── packages/
│   ├── content/                Zod definitions and content fingerprints
│   ├── shared/                 Wire types, protocol, schemas and constants
│   └── sim/                    Seeded terrain, collision, movement and game rules
├── tools/
│   ├── assets/                 EZ-Tree, Sharp, glTF Transform and Meshopt builders
│   ├── bots/                   Planned load-test tooling
│   └── repo-index/             Local source snapshot generator and reader
├── assets/                     Icon source and third-party credits
├── supabase/                   Local configuration and migration scaffold
├── docs/                       Game plan and engineering notes
├── .github/                    CI
├── .agents/ and .claude/       Shared Three.js skill guides and links
└── Root config                 pnpm workspace, lockfile, Node version, TypeScript, Vitest
```

Node 24+ and pnpm 12 run the workspace. The repo's `.nvmrc` selects Node 26. The checked-out versions include Three.js 0.187.0, Vite 8.4, TypeScript 7, Vitest 5.1 and Wrangler 4.169.1. Three.js r187 was the latest stable release at the audit. The kinematic controller lives in the deterministic TypeScript simulation. Supabase Auth/Postgres, R2 and queues are architecture plans or scaffolding. The current Worker exposes health and dev match routes, with live match state in memory and periodic checkpoints to the Durable Object’s SQLite-backed storage. [Three.js r187 release](https://github.com/mrdoob/three.js/releases/tag/r187)

## Deployment and runtime

Use the existing modular client/server deployment. The browser performs rendering and local prediction. The Worker routes connections to a Durable Object keyed by match, so separate matches already have separate instances. Keeping the match simulation in one authority avoids a network hop inside its tick. Splitting it into microservices would add deployment and coordination work without changing the browser's render budget. Split a workload only when measurements or ownership requirements justify it, such as asynchronous matchmaking or analytics.

In development, open `http://localhost:5173`. Vite serves the browser and proxies `/health`, the Durable Object smoke route and the match WebSocket to local Wrangler. The two local runtimes retain hot reload and Worker emulation. Production already packages the static build and API in the Worker origin. Named matches remain gated to dev environments. [Cloudflare Worker and Durable Object guidance](https://developers.cloudflare.com/workers/best-practices/)

## Graphics and profiling

| Preset | Resolution cap | Sun shadow map | Texture filtering | Grass |
|---|---:|---:|---:|---|
| Low | 0.8× | Off | Up to 2× anisotropic | Sparse tufts, MSAA off |
| Medium | 1.5× | 2048² | Up to 8× anisotropic | Moderately spaced tufts, MSAA requested |
| High | 3×, up to 12 MP | 4096² | 2K terrain scans and up to 16× anisotropic | Full curved blades and translucent tips |

The left-side gear or F2 opens Settings, with Graphics and Controls tabs. Applying a preset reloads the scene to change renderer context and asset settings. Only the selected preset is written to local storage. When storage is unavailable the current URL carries the selection. `quality=low`, `quality=medium` and `quality=high` override the saved choice. Existing `performance`, `balanced` and `ultra` links still select the corresponding tier. Use `scale=0.5` through `scale=1` for profiling at a reduced viewport resolution.

High keeps the Ultra close-range shading, including planar reflections, caustics and full-resolution materials. The High camera clips at 1,200 m, with fog covering the far edge and coarser terrain and foliage starting sooner. Medium uses sky-based reflections and keeps dynamic shadows. Low also reduces the water geometry and switches terrain and plants to their cheaper LODs sooner. Resolution respects the display pixel ratio and filtering respects the WebGL capability. The game shares one terrain material across islands. [WebGL back-buffer and batching guidance](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

Use `F3` or `?stats=1`. The overlay refreshes roughly twice a second and shows sampled FPS, p95 frame interval, CPU update/DOM and render submission, GPU render time when the browser exposes timer queries, drawing-buffer resolution, draw and triangle counts, resident resource counts and multiplayer RTT. Submitted counts include clipped geometry and shadow or viewmodel passes. Texture counts represent renderer resources. GPU timer results measure the render commands independently of CPU time. [WebGL disjoint timer queries](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query)

The local dev server accepts `?seed=1&benchmark=shore&quality=high` to open a fixed view with live metrics. The `inland` and `ocean` views cover dense foliage and open water. Keep the browser window size and device pixel ratio the same when comparing presets. The displayed FPS is a rolling sample, and p95 shows frame pacing.

The CPU already owns game simulation, input and network prediction while the GPU shades terrain, water, sky and foliage and generates grass blade geometry. WebGPU compute could compact visible grass or update purely visual particles. Its value depends on keeping the results on the GPU and comparing GPU time against WebGL. The current materials patch GLSL with `onBeforeCompile` and use custom shaders. A WebGPU renderer would need a TSL port and its own visual and device validation. [Three.js WebGPU renderer guide](https://threejs.org/manual/pages/webgpurenderer)

DLSS and Reflex use NVIDIA's native SDK and graphics APIs. This browser renderer can tune resolution, MSAA and anisotropy. Temporal upscaling would require a separate motion-vector and history pipeline with foliage and water testing. WebGL 2 offers no tessellation shader stages. Terrain chunk LODs and authored mesh LODs provide detail where it is visible. [NVIDIA Streamline](https://developer.nvidia.com/rtx/streamline) · [WebGL 2 specification](https://registry.khronos.org/webgl/specs/latest/2.0/)

## Apple M2 smoke benchmark from the first render audit

Headless Chrome reported the Apple M2 Metal backend. The browser rendered the seed 1 spawn at minute 5 with a 1440 × 900 CSS viewport and DPR 2. An independent animation-frame sampler took short runs in the paused view.

| Build | Drawing buffer | Observed FPS |
|---|---:|---:|
| Original | 2880 × 1800 | 15.8 |
| Balanced | 2160 × 1350 | 21.2–25.2 |
| High | 2880 × 1800 | 19.3 |
| Performance | 1440 × 900 | 33.8 |

The results vary with browser load and profiling. They are a smoke comparison on one scene and one Mac. During the instrumented balanced run, the overlay reported about 57 ms of GPU render time and about 5.4 ms of CPU render submission. The next target is GPU workload in grass, water and shadows. A representative performance matrix would also cover movement, dense forest, storms, night, Safari and Windows integrated GPUs.

A later M2 shoreline smoke scene with Ultra and planar reflections ran at about 12 FPS at 1872 × 1170 with fog. This is the highest-detail option. Use balanced for normal play on an M2. M5 and Pro Display hardware were outside the test environment.

## Asset assessment

| Runtime payload | Approximate size | Existing approach |
|---|---:|---|
| Trees and bushes | 8.2 MiB | Procedural EZ-Tree models, WebP maps, three LODs per variant |
| Terrain | 5.2 MiB standard, 20 MiB Ultra | Five scanned ground layers at 1024² or 2048² with color and packed normal/height arrays |
| Rocks and driftwood | 3.9 MiB standard, 23.04 MiB Ultra | Poly Haven scans, higher mesh budgets and 2K maps on Ultra |
| Marina | 2.5 MiB | Bundled piers and vehicles |
| Item props | 1.5 MiB | Scan-backed models, runtime icons |
| Plants | 1.1 MiB | Scan-based undergrowth and instancing |

The existing photoscanned ground, vegetation and rocks suit the realistic landscape. Tree geometry already has distant LODs and the GLB pipeline uses Meshopt. This pass corrects WebP extension metadata for the tree library without re-encoding its binary payload. The biggest texture cost to investigate next is the terrain arrays, which hold roughly 53 MiB of RGBA8 pixels including mips before driver overhead. Trial KTX2/Basis on a glTF asset family first. Terrain needs a separate texture-array path that preserves the normal/height channels and works across available GPU compressed formats. Compare GPU memory, loading and close-up artifacts before converting the whole library. [glTF WebP extension](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_texture_webp) · [Khronos KTX artist guide](https://github.com/KhronosGroup/3D-Formats-Guidelines/blob/main/KTXArtistGuide.md)

## Source snapshot

```sh
pnpm index:repo
node tools/repo-index/index.mjs read apps/client/src/game.ts
node tools/repo-index/index.mjs read <sha256-or-prefix>
```

The ignored `.nearshore-index/source.jsonl` stores one manifest record per indexed file and 100-line UTF-8 source chunks with paths, line spans and SHA-256 checksums. File and chunk lookups use this snapshot alone. Binary files have manifest checksums. A checksum identifies bytes and the chunk's `content` field carries the actual source. The build reads tracked paths from the working tree, skips symlinks and local environment credentials, and writes the snapshot atomically. Regenerate after edits or after staging new files to keep ranges and hashes current.


## Coast and atmosphere

The ocean adds five directional Gerstner components with independent wavelengths. Each component has phase `k · (D · x − c · t)`, with vertical sine displacement and horizontal cosine displacement. The latter crowds vertices towards the crest. A separate shallow run-up varies the waterline and the thin wet-sand film together. Boats sample the same wave function at bow, stern, port and starboard using local depth at each sample. This is an analytic surface and a visual buoyancy proxy. Exact shoaling, breaking-wave fluid dynamics and spray are outside the model. [NVIDIA GPU Gems water chapter](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models) · [Unreal Gerstner Water Waves](https://dev.epicgames.com/documentation/en-us/unreal-engine/simulating-waves-using-the-water-waves-asset-in-unreal-engine)

Ultra reflects the scene through a clipped planar camera, including the sky and visible vegetation. Small wave normals distort that image. Fresnel reflection increases at grazing angles, GGX distributes sun and moon highlights, and refracted path length drives approximate Beer–Lambert absorption in the shallows. Water blends into the existing color buffer with scalar opacity. The underlying terrain does not receive full RGB scene-color refraction. Crests compress the wave grid where some foam forms, while the shoreline has a separate broken wash band. [Unreal Single Layer Water shading](https://dev.epicgames.com/documentation/unreal-engine/single-layer-water-shading-model-in-unreal-engine)

Two cloud layers move with weather. Sun and moon rays sample gaps in procedural clouds and strengthen in mist, then weaken under heavy storms. These shafts are sky effects and appear in the water reflection. They do not cast volumetric shadows from individual trees or buildings. Clear daylight extends Ultra's fog distance and foliage coverage by up to 35%, and keeps terrain and tree detail 20% farther out. Fog and rain still pull visibility in. [NVIDIA volumetric light scattering](https://developer.nvidia.com/gpugems/gpugems3/part-ii-light-and-shadows/chapter-13-volumetric-light-scattering-post-process)

Grass grows in clumps governed by terrain exposure, slope, clearing and canopy. Leaves have backlighting and higher-frequency flutter layered over branch sway. Clouds, grass, tree crowns and waves react to the same storm state. Leaf-card filtering uses the texture footprint area and suppresses grazing slivers at close range. The shore uses signed water depth for coverage, so foam disappears on the dry side while wet sand retains its sheen. Coastal scrub uses existing shrub variants and scanned foliage. Seeded high-water deposits add groups of pebbles and smaller driftwood while respecting trails and placement exclusions. The Ultra rock pack preserves all model IDs and raises prepared geometry budgets, including 1,400 → 7,000 triangles for a moss-rock variant and 2,600 → 13,000 for the primary boulder. [NVIDIA vegetation animation and shading](https://developer.nvidia.com/gpugems/gpugems3/part-iii-rendering/chapter-16-vegetation-procedural-animation-and-shading-crysis)


## Interactive shoreline and visibility

Shore waves run up in small irregular groups and lose height over the inner beach. The full Gerstner swell remains offshore. Eight short-lived wake samples are shared by the local swimmer or driving player, and a 32-print buffer tracks local footfalls on sand. Boats, the camera, and the water shader share the same depth-aware wave function. A smooth immersion factor drives water shading, fog, and the sky backdrop so the scene keeps one medium when the camera crosses the surface. These effects are visual on the local client. They do not change the character's authoritative buoyancy height or add networked trails.

Clear-air fog starts farther from the player and uses a separate range from underwater haze. Ultra keeps terrain and tree detail farther out and aligns shadow movement to shadow-map texels. Its short-range terrain relief uses the source scan height channel to shift texture samples. The simulated surface and collisions stay on the authoritative terrain mesh. Grass uses two- or three-blade tufts with a minimum root elevation above the bare sand strip.

Ultra blends out short wave components as the polar grid gets too coarse to represent them. Reflections use mip filtering and less normal distortion at distance so a moving camera samples fewer sharp changes. The main and mirrored cameras stream separate vegetation instances. When the water surface is outside the main camera's view, the ocean and its reflection pass are skipped. Main-pass grass tiles reuse the same world lattice and submit only tiles within the view that may grow grass. A coarse lookup from the existing density atlas rejects empty tiles before their vertex shaders run, with padding for bilinear sampling. Off-screen casters can still cast visible shadows within the local shadow range.

The title screen shows the name and status over a dark backdrop during world generation, model loading and graphics warm-up, then reveals a live aerial orbit of the main island. The stylesheet and settings shell load ahead of the 3D chunk. Three.js has a separate immutable chunk so application updates can reuse it. Production source maps are opt-in through Vite's `--mode profile`. Production builds fingerprint model and texture URLs, and the Worker serves them with immutable HTTP cache headers. Shader preparation still happens for each new WebGL context. [Cloudflare static asset headers](https://developers.cloudflare.com/workers/static-assets/headers/) · [Vite chunking](https://vite.dev/guide/build.html#chunking-strategy)

The production solo client also uses IndexedDB for the two newest seeded archipelagos. Cached heightmaps, trails and site data go through the same sampling code as generated worlds. The cache key includes a fingerprint of the simulation source. If there is no matching entry or storage is unavailable, the client generates the terrain. Browser storage can be evicted. This cache skips terrain generation on repeat visits. Mesh setup and GPU work still run on the player’s device. [Browser storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
