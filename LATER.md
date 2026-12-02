# Later

Ideas that are out of scope for the current phase. Add a line, keep moving.

- Code-split the client bundle (three.js is ~600 kB) once there's a menu/lobby to load first.
- ESLint + Prettier in CI.
- Rapier compat build inlines its WASM (4.3 MB chunk, 1.7 MB gzip); switch to `@dimforge/rapier3d` + wasm plugin to stream the `.wasm`.
- Tree LODs (gltf-transform `simplify` per model) and chunked instancing so off-screen trees are culled; today ~3–4M tris on screen in forests.
- Rebinding UI + persisting bindings/look sensitivity to settings (the action table already supports it).
- Water extras: reflections of the island (screen-space or a low-res planar pass without vegetation), caustics on the seabed, wet-sand darkening that follows the swash, wakes and splashes when swimming.
- Head bob / footstep camera motion, landing dip.
- Serve GLBs from R2 behind the CDN with hashed names (§6.3) instead of `public/`.
- Wind-matched shadows for foliage (custom depth material with the sway).
- Free tier of the nature kit lacks palms/tropical plants; check the Pro tier or other CC0 packs for a more tropical jungle.
- Terrain textures as KTX2/Basis array textures (today 5 MB of WebP, ~56 MB of GPU memory decoded) and served from R2.
- Terrain LOD: lower-resolution chunks in the distance (today 820k terrain triangles, culled per 64 m chunk).
- Realistic vegetation to match the terrain: grass and rocks are realistic now, but trees, bushes, ferns and flowers are still the stylized nature kit; look for CC0 realistic trees and plants.
- Rock variety: tilt boulders to the slope, add cliff/outcrop scans (Poly Haven `rock_face_*`, `coast_rocks_*`) on steep faces and at the shore.
- Final world colors: the user will send a palette to apply in unorthodox ways ("out of this world"); terrain tints, grass gradient, sky and fog all already come from `palette.ts`.
- Trail details: wooden steps or signposts at trailheads and junctions, ruts and puddles, trail-side rocks.
- Distant-terrain look: macro color texture or satellite-style albedo so the island reads well from the summit and from boats.
