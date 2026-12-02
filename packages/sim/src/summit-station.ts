import type { StaticBox, StaticCylinder } from './collision.ts';
import { CONTROL_HUT, createLayoutBuilder } from './site-kit.ts';
import type { SiteSlot, Terrain, Vec3 } from './terrain.ts';

/**
 * Summit Space Station layout (§4 #1): where the platform, rocket, tower and
 * hut stand, their colliders and the repair spots. Shared by the client
 * (which draws the station around it) and the server (which collides players
 * against it). Local frame: meters from the pad center, +z faces where the
 * main trail arrives, y up from the pad.
 */
export const SUMMIT_STATION = {
  platform: { x: 0, z: -4.5, radius: 6.5, height: 0.3 },
  rocket: { radius: 1.3, bodyHeight: 12, noseHeight: 4.5, lift: 1.8 },
  tower: { x: 4.4, z: -4.5, width: 2.6, height: 19, section: 3.2 },
  hut: { x: -7.5, z: 5, ...CONTROL_HUT },
} as const;

export interface LocalPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A repair or boarding spot: where to aim (`at`) and where its status lamp sits, in the local frame. */
export interface SpotLayout {
  readonly id: string;
  readonly at: LocalPoint;
  readonly lamp: LocalPoint;
  /** On the rocket (moves with it at liftoff). */
  readonly onRocket: boolean;
}

export interface StationLayout {
  /** Pad center, world space. */
  readonly center: Vec3;
  /** Rotation of the local frame about y. */
  readonly yaw: number;
  readonly boxes: readonly StaticBox[];
  readonly cylinders: readonly StaticCylinder[];
  readonly spots: readonly SpotLayout[];
  /** Local → world. */
  toWorld(p: LocalPoint): Vec3;
}

/** Yaw that turns local +z toward where a trail reaches the pad (the one passing closest to its edge). */
export function arrivalYaw(terrain: Terrain, site: SiteSlot): number {
  let best: { x: number; z: number } | null = null;
  let bestErr = Infinity;
  for (const trail of terrain.trails.trails) {
    for (const p of trail.points) {
      const err = Math.abs(Math.hypot(p.x - site.x, p.z - site.z) - site.radius * 1.4);
      if (err < bestErr) {
        bestErr = err;
        best = p;
      }
    }
  }
  if (!best) return 0;
  return Math.atan2(best.x - site.x, best.z - site.z);
}

/** Solid parts of the station and its repair spots, on a summit-like pad. */
export function summitStationLayout(terrain: Terrain, site: SiteSlot = terrain.sites.summit): StationLayout {
  const kit = createLayoutBuilder(site, arrivalYaw(terrain, site));
  const { box, cylinder, spot } = kit;
  const { platform: P, rocket: R, tower: T, hut: H } = SUMMIT_STATION;
  const deck = P.height;
  const base = deck + R.lift;
  cylinder(P.x, P.z, P.radius, P.height);

  // Rocket body and its access panels: fuel port (+z), pressure valve (-x), engine bay (-z).
  cylinder(P.x, P.z, R.radius + 0.4, base + R.bodyHeight + R.noseHeight);
  spot('fuel_port', { x: P.x, y: base + 1.0, z: P.z + R.radius + 0.08 }, { x: P.x + 0.32, y: base + 1.3, z: P.z + R.radius + 0.03 }, true);
  spot('pressure_valve', { x: P.x - R.radius - 0.2, y: base + 0.7, z: P.z }, { x: P.x - R.radius - 0.03, y: base + 1.05, z: P.z + 0.3 }, true);
  spot('engine_bay', { x: P.x, y: base + 0.55, z: P.z - R.radius - 0.06 }, { x: P.x + 0.55, y: base + 0.85, z: P.z - R.radius - 0.03 }, true);

  // Service tower, with the lift gate (+z), cable tray (+x) and umbilical winch (-z) at its foot.
  const half = T.width / 2;
  box(T.width + 0.3, T.height, T.width + 0.3, T.x, deck + T.height / 2, T.z);
  const gateZ = T.z + half + 0.12;
  spot('lift_gate', { x: T.x, y: deck + 1.1, z: gateZ + 0.05 }, { x: T.x + 0.7, y: deck + 2.6, z: gateZ + 0.05 });
  box(0.25, 0.9, 1.4, T.x + half + 0.25, deck + 1.15, T.z);
  spot('cable_tray', { x: T.x + half + 0.4, y: deck + 1.15, z: T.z }, { x: T.x + half + 0.4, y: deck + 1.75, z: T.z + 0.55 });
  box(1.1, 0.7, 0.55, T.x, deck + 0.35, T.z - half - 0.35);
  spot('umbilical_winch', { x: T.x, y: deck + 0.95, z: T.z - half - 0.65 }, { x: T.x + 0.65, y: deck + 1.2, z: T.z - half - 0.62 });

  // Control hut: walls with a doorway facing the trail; console and power rack inside.
  kit.hut(H);

  // Dressing: barrels by the tower (clear of the cable tray), the generator by the hut, crates by the platform.
  cylinder(T.x + 2.5, T.z + 2.5, 0.9, 0.9);
  cylinder(H.x + H.width / 2 + 0.9, H.z - 0.8, 0.5, 0.6);
  cylinder(P.x - P.radius - 1.5, P.z + 0.2, 1.1, 0.5);

  return kit.build();
}
