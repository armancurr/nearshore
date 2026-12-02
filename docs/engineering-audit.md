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

| URL option | Resolution cap | Sun shadow map | Terrain filtering | Grass |
|---|---:|---:|---:|---|
| `quality=performance` | 1× | 1024² | Up to 4× anisotropic | Wider-spaced blades, MSAA off |
| `quality=balanced` or omitted | 1.5× | 2048² | Up to 8× anisotropic | Full density, MSAA requested |
| `quality=high` | 2× | 3072² | Up to 16× anisotropic | Full density, MSAA requested |

Resolution also respects the display pixel ratio and filtering respects the WebGL capability. At Retina 2×, balanced shades 56.25% as many output pixels as the old 2× cap. Grass skips atlas, wind, and lighting work as early as its rejection criteria allow. The performance preset reduces the submitted grass triangles from about 4.7 million to 2.6 million by increasing lattice spacing while preserving the ring radii. The game shares one terrain material across islands. [WebGL back-buffer and batching guidance](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

Use `F3` or `?stats=1`. The overlay refreshes roughly twice a second and shows sampled FPS, p95 frame interval, CPU update/DOM and render submission, GPU render time when the browser exposes timer queries, drawing-buffer resolution, draw and triangle counts, resident resource counts and multiplayer RTT. Submitted counts include clipped geometry and shadow or viewmodel passes. Texture counts represent renderer resources. GPU timer results measure the render commands independently of CPU time. [WebGL disjoint timer queries](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query)

The CPU already owns game simulation, input and network prediction while the GPU shades terrain, water, sky and foliage and generates grass blade geometry. WebGPU compute could compact visible grass or update purely visual particles. Its value depends on keeping the results on the GPU and comparing GPU time against WebGL. The current materials patch GLSL with `onBeforeCompile` and use custom shaders. A WebGPU renderer would need a TSL port and its own visual and device validation. [Three.js WebGPU renderer guide](https://threejs.org/manual/pages/webgpurenderer)

DLSS and Reflex use NVIDIA's native SDK and graphics APIs. This browser renderer can tune resolution, MSAA and anisotropy. Temporal upscaling would require a separate motion-vector and history pipeline with foliage and water testing. WebGL 2 offers no tessellation shader stages. Terrain chunk LODs and authored mesh LODs provide detail where it is visible. [NVIDIA Streamline](https://developer.nvidia.com/rtx/streamline) · [WebGL 2 specification](https://registry.khronos.org/webgl/specs/latest/2.0/)

## Apple M2 smoke benchmark

Headless Chrome reported the Apple M2 Metal backend. The browser rendered the seed 1 spawn at minute 5 with a 1440 × 900 CSS viewport and DPR 2. An independent animation-frame sampler took short runs in the paused view.

| Build | Drawing buffer | Observed FPS |
|---|---:|---:|
| Original | 2880 × 1800 | 15.8 |
| Balanced | 2160 × 1350 | 21.2–25.2 |
| High | 2880 × 1800 | 19.3 |
| Performance | 1440 × 900 | 33.8 |

The results vary with browser load and profiling. They are a smoke comparison on one scene and one Mac. During the instrumented balanced run, the overlay reported about 57 ms of GPU render time and about 5.4 ms of CPU render submission. The next target is GPU workload in grass, water and shadows. A representative performance matrix would also cover movement, dense forest, storms, night, Safari and Windows integrated GPUs.

## Asset assessment

| Runtime payload | Approximate size | Existing approach |
|---|---:|---|
| Trees and bushes | 8.2 MiB | Procedural EZ-Tree models, WebP maps, three LODs per variant |
| Terrain | 5.2 MiB | Five 1024² scanned ground layers with color and packed normal/height arrays |
| Rocks | 3.9 MiB | Poly Haven scans, shared geometry and materials |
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
