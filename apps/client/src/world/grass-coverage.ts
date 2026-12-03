const CELL_SIZE = 8;

/** Coarse occupancy from the same nonzero density texels the grass shader reads. */
export function createGrassCoverage(bound: number, sampleSpacing: number) {
  const radius = Math.ceil(bound / CELL_SIZE);
  const side = radius * 2;
  const stride = side + 1;
  const cells = new Uint32Array(stride * stride);
  const coordinate = (position: number) => Math.floor(position / CELL_SIZE) + radius;
  // A positive texel influences its neighbors through bilinear filtering.
  const padding = sampleSpacing + 0.01;
  const clamp = (index: number) => Math.max(0, Math.min(side, index));

  return {
    mark(x: number, z: number) {
      cells[(coordinate(z) + 1) * stride + coordinate(x) + 1] = 1;
    },
    build() {
      // The summed-area table tests each rectangle with four reads.
      for (let z = 1; z <= side; z++) {
        let row = 0;
        for (let x = 1; x <= side; x++) {
          const index = z * stride + x;
          row += cells[index]!;
          cells[index] = cells[index - stride]! + row;
        }
      }
      return (minX: number, minZ: number, maxX: number, maxZ: number) => {
        const left = clamp(coordinate(minX - padding));
        const right = clamp(coordinate(maxX + padding) + 1);
        const top = clamp(coordinate(minZ - padding)) * stride;
        const bottom = clamp(coordinate(maxZ + padding) + 1) * stride;
        return cells[bottom + right]! - cells[bottom + left]! - cells[top + right]! + cells[top + left]! > 0;
      };
    },
  };
}
