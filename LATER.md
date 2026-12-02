# Later

Ideas that are out of scope for the current phase. Add a line, keep moving.

- Code-split the client bundle (three.js is ~600 kB) once there's a menu/lobby to load first.
- ESLint + Prettier in CI.
- Tree LODs (gltf-transform `simplify` per model) and chunked instancing so off-screen trees are culled; today ~3–4M tris on screen in forests.
- Rebinding UI + persisting bindings/look sensitivity to settings (the action table already supports it).
- Water extras: reflections of the island (screen-space or a low-res planar pass without vegetation), caustics on the seabed, wet-sand darkening that follows the swash, wakes and splashes when swimming.
- Head bob / footstep camera motion, landing dip.
- Serve GLBs from R2 behind the CDN with hashed names (§6.3) instead of `public/`.
- Wind-matched shadows for foliage (custom depth material with the sway).
- Palms and tropical plants for a more tropical jungle (EZ-Tree has no palm preset; look for CC0 scans).
- Terrain textures as KTX2/Basis array textures (today 5 MB of WebP, ~56 MB of GPU memory decoded) and served from R2.
- Terrain LOD: lower-resolution chunks in the distance (today 820k terrain triangles, culled per 64 m chunk).
- Rock variety: tilt boulders to the slope, add cliff/outcrop scans (Poly Haven `rock_face_*`, `coast_rocks_*`) on steep faces and at the shore.
- Palette follow-ups: reflect the clouds in the sea, give the HUD (`palette.ui`) and the collapse ash/ember accents colors from the swatches.
- Trail details: wooden steps or signposts at trailheads and junctions, ruts and puddles, trail-side rocks.
- Distant-terrain look: macro color texture or satellite-style albedo so the island reads well from the summit and from boats.
- Item discoverability: a faint glint/sparkle on loose items when sunlit (or at flashlight range at night); small pale items (flashlight, wrench) blend into the trail.
- Interact prompt shows the gamepad button (X) when playing on a pad; line-of-sight check so items behind a rock or trunk can't be picked up.
- Held-item polish: per-item hand poses tuned in-game, sway from look motion, a hand/arm model, drop and throw animations.
- Hotbar icons: tighter framing for long thin tools (crowbar, wrench), so they read at 64 px.
- CC0 models for the battery and wire spool (procedural placeholders today).
- Escape site layouts as content (component positions, colliders, interaction points) instead of a client builder per escape (`world/station.ts`), so new escapes stay definition-only.
- Station art pass: realistic rocket, tower and hut (search CC0/CC-BY first), concrete texture on the pad, warning stripes, signage; rocket visible from the beaches as a landmark.
- Per-fault inspection points (look at the engine bay, the cable tray) instead of one console; symptoms you can see in the world (sparking leads, a gauge on empty).
- Quick vs proper fixes (dropped from Phase 3 for now): e.g. a content-defined bodge per fault with fewer parts/tools and a seeded chance to fail during the launch countdown, after which it needs a proper fix.
- Launch polish: a lift ride up the tower instead of a cut to the pad camera, launch sound and rumble, the rocket and exhaust seen from across the island (§5.3 visible launches), soft particles so smoke doesn't clip into the pad.
- Repair feel: per-fault animations (hands, sparks, the fuel hose), a sound per repair, sabotage hooks on partly done repairs (Phase 4).
- Netcode polish: player–player collision (capsules pass through each other today); name tags over avatars; avatar walk/swim animation instead of a sliding capsule; lag compensation for hits (needs combat first).
- Spawns: spread seats over different trailheads when there are enough, instead of independent picks (two seats can land within a meter of each other).
- Dev tooling: a server-side dev teleport for play-testing online (client `nearshore.teleport` is corrected back by the server).
- Graphics quality setting for low-end GPUs: grass ring density, tree LOD distances, plant draw distance (today ~7–14M triangles in forest views, 60 fps on an M-series Mac).
- Grass translucency (light through blades against the sun) and a trampled path where players walk.
- Smaller trees.glb (8.6 MB): 512 px bark, shared leaf atlases, KTX2.
- Leaf litter, fallen logs (Poly Haven `dead_tree_trunk`) and stumps (`tree_stump_01`/`02`) on the forest floor.
