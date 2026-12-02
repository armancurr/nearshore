# tools/assets

`gltf-transform` scripts that turn downloaded packs into optimized GLBs (§6.4, §8). Source packs are not committed; record every pack in `assets/CREDITS.md` first.

## Stylized Nature MegaKit

1. Download the free **Standard** version from https://quaternius.com/packs/stylizednaturemegakit.html (CC0) and unzip it.
2. Build the GLB:

   ```sh
   pnpm --filter @nearshore/tools-assets nature "/path/to/Stylized Nature MegaKit/glTF"
   ```

This writes `apps/client/public/assets/nature/nature.glb`: one root node per model (named after the file, e.g. `CommonTree_1`), shared textures stored once as 1024px WebP, geometry meshopt-compressed. Vegetation content definitions (`packages/content/src/defs/vegetation.ts`) refer to models by those node names.
