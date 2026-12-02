# Later

Ideas that are out of scope for the current phase. Add a line, keep moving.

- Code-split the client bundle (three.js is ~600 kB) once there's a menu/lobby to load first.
- ESLint + Prettier in CI.
- Rapier compat build inlines its WASM (4.3 MB chunk, 1.7 MB gzip); switch to `@dimforge/rapier3d` + wasm plugin to stream the `.wasm`.
- Tree LODs (gltf-transform `simplify` per model) and chunked instancing so off-screen trees are culled; today ~3–4M tris on screen in forests.
- Rebinding UI + persisting bindings/look sensitivity to settings (the action table already supports it).
- Animated water shader (waves, shore foam, depth color) instead of a flat plane.
- Head bob / footstep camera motion, landing dip.
- Serve GLBs from R2 behind the CDN with hashed names (§6.3) instead of `public/`.
- Wind-matched shadows for foliage (custom depth material with the sway).
- Free tier of the nature kit lacks palms/tropical plants; check the Pro tier or other CC0 packs for a more tropical jungle.
