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
- Boats online: boat state on the Match DO (driver seat, inputs like the character), and remote players seen at the helm.
- Boat feel: engine sound tied to throttle, bow spray and a foam wake, a first-person helm view as an option, collision with other boats and swimmers.
- Pier ladders (climb out of the water onto the deck) and mooring ropes that tie the boat when it's at its berth.
- Hide the "TENEDOS" name on the boat's hull texture (or paint a name per island).
- The Nearshore: a proper model (search CC0 / CC-BY sci-fi ships), its shadow sweeping over the islands, engine hum as it passes
- Launch windows: only dock when the Nearshore is overhead (or within reach), so timing a launch to its pass matters
- Radio Mast hold: something to defend the landing zone against once wildlife exists (§4 "defend the landing zone")
- Real tunnel caves that go into a hill (needs holes in the terrain heightmap, or mesh terrain pieces); rock shelters stand in for now.
- Wildlife (2026-12-02: "Animals will be done later"): which animals and how dangerous, still to decide.
- Weather: swimming harder in a rough sea (needs the server to know the match clock to stay in step), thunder and rain sound (no audio yet), wind as its own weather (gusts pushing boats and the balloon), wet ground darkening, rain ripples on the sea.
- Vehicles: a real character model for riders (today a grey-box capsule figure), bike wheels split from the frame so they spin and the fork steers, a speedboat as a faster third craft, fuel for every engine, bikes and jet skis online, vehicle markers on the map, dust trails and tire marks, a crash (thrown off) when a bike hits a tree fast.
- Performance (measured 2026-12-02 on an M-series Mac at Retina resolution, after the transmission fix: ~8–9.5 ms a frame in forest views): the grass rings are the biggest cost left (~5 ms, ~4.7M triangles in view; fewer blades or a shorter dense ring), a graphics setting for render scale (pixel ratio 2 → 1.5 saves ~20%) and MSAA, a few one-time shader compiles still stall ~75–125 ms the first time some objects come into view (decor materials compiled twice under different keys, a shadow depth variant), WebGPU (`WebGPURenderer` + TSL) only once the custom shaders (grass, terrain, water, sky, rain) are worth porting.

