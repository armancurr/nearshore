import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Terrain } from '@nearshore/sim';

export type Rapier = typeof RAPIER_NS;

/** Static solid the player can't walk through (tree trunk, boulder). */
export interface StaticCylinder {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

/** Static box (walls, platforms): center, half extents, rotation about y. */
export interface StaticBox {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  rotY: number;
}

export interface Physics {
  rapier: Rapier;
  world: RAPIER_NS.World;
}

/**
 * Client physics (§6.1): Rapier for the kinematic character controller.
 * The world only holds static colliders; gravity is applied by the
 * controller itself, so the server can mirror it without a full rigid-body sim.
 */
export async function createPhysics(
  terrain: Terrain,
  solids: readonly StaticCylinder[],
  boxes: readonly StaticBox[] = [],
): Promise<Physics> {
  // Loaded lazily: the module embeds its WASM and is ~2 MB.
  const rapier = (await import('@dimforge/rapier3d-compat')).default;
  await rapier.init();

  const world = new rapier.World({ x: 0, y: 0, z: 0 });

  // Rapier heightfields are column-major with rows along z; the sim grid is
  // row-major with rows along x, so transpose.
  const { resolution: n, size } = terrain.params;
  const heights = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      heights[ix * n + iz] = terrain.heights[iz * n + ix]!;
    }
  }
  world.createCollider(
    rapier.ColliderDesc.heightfield(n - 1, n - 1, heights, { x: size, y: 1, z: size }),
  );

  for (const s of solids) {
    world.createCollider(
      rapier.ColliderDesc.cylinder(s.height / 2, s.radius).setTranslation(s.x, s.y + s.height / 2, s.z),
    );
  }

  for (const b of boxes) {
    const half = b.rotY / 2;
    world.createCollider(
      rapier.ColliderDesc.cuboid(b.hx, b.hy, b.hz)
        .setTranslation(b.x, b.y, b.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }),
    );
  }

  // Invisible walls at the edge of the map.
  const half = size / 2 - 4;
  const wall = (x: number, z: number, hx: number, hz: number) =>
    world.createCollider(rapier.ColliderDesc.cuboid(hx, 400, hz).setTranslation(x, 0, z));
  wall(half + 1, 0, 1, half + 2);
  wall(-half - 1, 0, 1, half + 2);
  wall(0, half + 1, half + 2, 1);
  wall(0, -half - 1, half + 2, 1);

  return { rapier, world };
}
