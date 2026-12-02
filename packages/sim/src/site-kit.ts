import type { StaticBox, StaticCylinder } from './collision.ts';
import type { LocalPoint, SpotLayout, StationLayout } from './summit-station.ts';
import type { Vec3 } from './terrain.ts';

/**
 * Building blocks for escape site layouts: a local frame on the site's pad
 * (meters from the center, +z toward where the trail arrives, y up from the
 * pad), colliders and repair spots placed in it, and the control hut every
 * site shares (players inspect an escape at the console inside).
 */

/** The control hut: four walls with a doorway facing +z, console against the back wall, power rack on the left. */
export interface HutSpec {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly wall: number;
  readonly door: number;
  readonly doorHeight: number;
}

export const CONTROL_HUT = { width: 6, depth: 4.5, height: 3, wall: 0.2, door: 1.3, doorHeight: 2.2 } as const;

/** Where the console and the power rack stand inside a hut (local frame). */
export function hutFittings(H: HutSpec) {
  const consoleZ = H.z - H.depth / 2 + 0.55;
  const rackX = H.x - H.width / 2 + 0.45;
  return { consoleZ, rackX, rackZ: H.z - 0.3 };
}

export function createLayoutBuilder(center: Vec3, yaw: number) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const toWorld = (p: LocalPoint): Vec3 => ({ x: center.x + p.x * cos + p.z * sin, y: center.y + p.y, z: center.z - p.x * sin + p.z * cos });
  const boxes: StaticBox[] = [];
  const cylinders: StaticCylinder[] = [];
  const spots: SpotLayout[] = [];

  const builder = {
    toWorld,
    /** Box [w, h, d] centered at local (x, y, z), turned with the site (plus `rotY`). */
    box(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0) {
      const c = toWorld({ x, y, z });
      boxes.push({ x: c.x, y: c.y, z: c.z, hx: w / 2, hy: h / 2, hz: d / 2, rotY: yaw + rotY });
    },
    /** Upright cylinder standing at local (x, z) from local height `y`. */
    cylinder(x: number, z: number, radius: number, height: number, y = 0) {
      const c = toWorld({ x, y, z });
      cylinders.push({ x: c.x, y: c.y, z: c.z, radius, height });
    },
    /** A repair or boarding spot; `onVehicle` spots ride the vehicle at launch. */
    spot(id: string, at: LocalPoint, lamp: LocalPoint, onVehicle = false) {
      spots.push({ id, at, lamp, onRocket: onVehicle });
    },
    /** The control hut's walls, console (`console` spot) and power rack (`power_rack` spot), standing at local height `y`. */
    hut(H: HutSpec, y = 0) {
      const wy = y + H.height / 2;
      builder.box(H.width, H.height, H.wall, H.x, wy, H.z - H.depth / 2);
      builder.box(H.wall, H.height, H.depth, H.x - H.width / 2, wy, H.z);
      builder.box(H.wall, H.height, H.depth, H.x + H.width / 2, wy, H.z);
      const side = (H.width - H.door) / 2;
      builder.box(side, H.height, H.wall, H.x - H.width / 2 + side / 2, wy, H.z + H.depth / 2);
      builder.box(side, H.height, H.wall, H.x + H.width / 2 - side / 2, wy, H.z + H.depth / 2);
      const { consoleZ, rackX, rackZ } = hutFittings(H);
      builder.box(2.2, 0.9, 0.7, H.x, y + 0.45, consoleZ);
      builder.spot('console', { x: H.x, y: y + 1.0, z: consoleZ }, { x: H.x + 0.95, y: y + 1.85, z: consoleZ - 0.3 });
      builder.box(0.6, 1.9, 1.2, rackX, y + 0.95, rackZ);
      builder.spot('power_rack', { x: rackX + 0.31, y: y + 1.2, z: rackZ }, { x: rackX + 0.31, y: y + 1.75, z: rackZ - 0.45 });
    },
    build(): StationLayout {
      return { center: { x: center.x, y: center.y, z: center.z }, yaw, boxes, cylinders, spots, toWorld };
    },
  };
  return builder;
}
