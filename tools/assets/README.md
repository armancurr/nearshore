# tools/assets

`gltf-transform` scripts that turn downloaded packs into optimized GLBs (§6.4, §8). Source packs are not committed; record every pack in `assets/CREDITS.md` first.

## Trees and bushes (EZ-Tree)

```sh
pnpm --filter @nearshore/tools-assets trees
```

Generates the trees and bushes in `build-trees.ts` (`TREES`) with [EZ-Tree](https://github.com/dgreenheck/ez-tree) (MIT) in Node and writes `apps/client/public/assets/trees/trees.glb`: one root node per tree (`Oak_1`, `Pine_2`, `Bush_1`, …) plus `<name>_lod1` and `<name>_lod2` variants with fewer, larger leaf cards and simplified bark, which the vegetation streamer swaps to at a distance. Leaf normals are bent outward from the crown so a canopy lights as a volume. Bark textures (Poly Haven and texturecan, CC0) and leaf cards ship with EZ-Tree.

## Ground plants

```sh
pnpm --filter @nearshore/tools-assets plants
```

Downloads the Poly Haven plant scans listed in `build-plants.ts` (`PLANTS`) and writes `apps/client/public/assets/plants/plants.glb`. Scans that hold several variants side by side are split into one root node per variant, named after the scan's node (`fern_02_b`, `calathea_orbifolia_01_a`, …). Leaves are alpha-tested (MASK) and simplified hard, since the vegetation layers instance them by the thousand. Shares its pipeline with the item props (`pack.ts`).

## Terrain textures

```sh
pnpm --filter @nearshore/tools-assets terrain
```

Downloads the CC0 ground textures listed in `build-terrain.ts` (`LAYERS`: Poly Haven and ambientCG, 1K) into `tools/assets/.cache/` and writes two 1024px WebP files per terrain layer to `apps/client/public/assets/terrain/`:

- `<layer>_albedo.webp`: base color.
- `<layer>_normal.webp`: OpenGL normal XY in RG and the height map in B (near-lossless, so the packed channels stay separate).

The client loads them into two texture arrays (`apps/client/src/world/terrain.ts`, `TERRAIN_LAYERS` order). To swap a layer's texture, change its entry in `LAYERS`, rebuild, and update `assets/CREDITS.md`.

## Rocks

```sh
pnpm --filter @nearshore/tools-assets rocks
```

Downloads the Poly Haven rock scans listed in `build-rocks.ts` (`ROCKS`, 1K glTF) into `tools/assets/.cache/models/` and writes `apps/client/public/assets/rocks/rocks.glb`:

- Multi-rock sets are split into one root node per rock (`rock_moss_set_01_1`, …); single scans keep their id (`boulder_01`).
- Each rock is simplified to its triangle budget (the scans are 5k–66k triangles) and normalized to a **1 m footprint**, centered, resting on y = 0, so a vegetation layer's `scale` is the rock's width in meters.
- Sources with `pebbleTriangles` also get a very low-poly `<name>_pebble` copy for small scattered stones.

The vegetation system loads `rocks.glb` next to `nature.glb`; content layers refer to rocks by node name.

## Item props

```sh
pnpm --filter @nearshore/tools-assets props
```

Downloads the Poly Haven prop scans listed in `build-props.ts` (`PROPS`, 1K glTF) into `tools/assets/.cache/models/` and writes `apps/client/public/assets/props/props.glb`:

- One root node per prop, named after its Poly Haven id (`metal_jerrycan`, `crowbar_01`, …), with all sub-meshes baked in.
- **Real-world size** (meters), centered on x/z, resting on y = 0. `rotate` lays long props (crowbar, wrench) down the way they rest on the ground.
- Simplified to a triangle budget, textures 512px WebP, geometry meshopt-compressed.

Item definitions (`packages/content/src/defs/items.ts`) refer to props by node name; `proc_*` models are procedural props built by the client (`apps/client/src/world/props.ts`) for items with no fitting CC0 model.

## Marina (pier and motorboat)

```sh
pnpm --filter @nearshore/tools-assets marina
```

Writes `apps/client/public/assets/marina/marina.glb` from Poly Haven's `modular_wooden_pier` (CC0), the "Fisher boat" by Batuhan13, the "Jetski" by cm21 and the "Dirt Bike" by KobieCaestecker (all CC BY 4.0, downloaded from the Objaverse mirror of Sketchfab into `.cache/objaverse/`):

- `pier_mid`, `pier_mid_b`, `pier_end`, `pier_ramp`: pier sections centered on their footprints, deck at y = 0, running along z (sea end toward +z). Section spacing and the ramp's drop are in `MARINA` (`packages/sim/src/marina.ts`); change both together.
- `fishing_boat`: scaled to 6.2 m, bow toward −z, origin on the waterline (`BOAT_WATERLINE`). Hull size and draft are in `MARINA_BOAT`.
- `jet_ski`: scaled to 3.2 m, simplified to 9k triangles, bow toward −z, origin on the waterline (`floor` in `VEHICLES`). Hull size is `JET_SKI_HULL`.
- `dirt_bike`: scaled to 2.1 m, front toward −z, tires on y = 0. Its size and wheelbase are in `BIKE` (`packages/sim/src/bike.ts`). The build prints where each vehicle's highest point is (the handlebars, toward −z) to check the turn.

## Player avatars

```sh
GITHUB_TOKEN=$(gh auth token) pnpm --filter @nearshore/tools-assets avatars
```

Writes `apps/client/public/assets/avatars/<Name>.glb`, one per entry in `AVATARS` (`build-avatars.ts`), from Microsoft Rocketbox (MIT). The FBX sources and clips download from GitHub into `.cache/rocketbox/`; `GITHUB_TOKEN` only avoids the API rate limit. Blender (`blender` on PATH, or `BLENDER`) runs `blender/avatars.py`:

- Rebuilds the materials as plain PBR.
- Bakes each clip in `CLIPS` onto the avatar's own bones through world-space constraints; the clips' rest pose isn't the avatars'.
- Drops the travel across the ground, so the clips play in place.

The client (`world/characters.ts`) needs each gait clip's capture speed (`GAITS`); change it with the clip. Character order is seat order (`CHARACTER_NAMES` in the client).

## Horses

```sh
pnpm --filter @nearshore/tools-assets horses
```

Writes `apps/client/public/assets/horses/horse.glb` from the "Horse" by sevketkabatas (CC BY 4.0, Objaverse mirror of Sketchfab). The source rig has one bone for both forelegs and one for both hind legs, so `blender/horse.py` replaces it:

- **Mesh:** freezes the standing rest pose, scales it to 1.65 m at the withers, puts the hooves on the ground and centres the origin between them. It faces +z after export.
- **Rig:** fits a four-legged rig from measured landmarks (the `L` table, in source units).
- **Skin:** weights each vertex by its distance to the nearest bones, scaled by each bone's flesh radius. Bone heat fails on this mesh.
- **Gaits:** authors idle, walk, trot, canter and gallop as hoof paths solved by two-bone IK, with body bob and pitch, neck nod and tail, then bakes them to bone keys. Each gait's footfall order, duty factor and stride are in `GAITS`.

The script prints each clip's ground speed. The client's `CLIP_SPEED` (`world/horses.ts`) must match it. Riding (speeds, turning, slopes) is `HORSE` in `packages/sim/src/horse.ts`.

Rebuild the native 2048² Ultra terrain set with `pnpm --filter @nearshore/tools-assets terrain:ultra`. The builder uses the higher-resolution originals for the same CC0 sources. The standard terrain command still emits 1024² maps.

Rebuild the Ultra rock and driftwood pack with `pnpm --filter @nearshore/tools-assets rocks:ultra`. It uses native 2K scans, larger mesh budgets, and the same model IDs as the standard pack.
