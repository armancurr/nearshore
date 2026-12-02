/**
 * Light static collision (§7.4: "heightmap terrain + simple static colliders
 * + kinematic capsules"). Vertical cylinders (trunks, boulders, the rocket)
 * and boxes rotated about y (walls, platforms), bucketed in a grid so a
 * player only tests what's near. Runs the same on the server and the client.
 */

/** Static vertical cylinder, standing on `y`. */
export interface StaticCylinder {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

/** Static box: center, half extents, rotation about y (three.js convention). */
export interface StaticBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly rotY: number;
}

export interface Ground {
  heightAt(x: number, z: number): number;
  /** Slope in degrees. */
  slopeAt(x: number, z: number): number;
}

interface Shape {
  readonly kind: 'cylinder' | 'box';
  readonly x: number;
  readonly z: number;
  readonly bottom: number;
  readonly top: number;
  /** Cylinder radius, or box half extents and rotation. */
  readonly r: number;
  readonly hx: number;
  readonly hz: number;
  readonly cos: number;
  readonly sin: number;
}

const CELL = 8;

export interface CollisionWorld {
  readonly ground: Ground;
  /** Players stay within ±bound on x and z. */
  readonly bound: number;
  /** Calls `visit` once for every shape whose footprint may come within `r` of (x, z). */
  near(x: number, z: number, r: number, visit: (s: Shape) => void): void;
  readonly shapeCount: number;
}

export type CollisionShape = Shape;

export function createCollisionWorld(
  ground: Ground,
  bound: number,
  cylinders: readonly StaticCylinder[],
  boxes: readonly StaticBox[],
): CollisionWorld {
  const shapes: Shape[] = [
    ...cylinders.map(
      (c): Shape => ({ kind: 'cylinder', x: c.x, z: c.z, bottom: c.y, top: c.y + c.height, r: c.radius, hx: 0, hz: 0, cos: 1, sin: 0 }),
    ),
    ...boxes.map(
      (b): Shape => ({
        kind: 'box',
        x: b.x,
        z: b.z,
        bottom: b.y - b.hy,
        top: b.y + b.hy,
        r: Math.hypot(b.hx, b.hz),
        hx: b.hx,
        hz: b.hz,
        cos: Math.cos(b.rotY),
        sin: Math.sin(b.rotY),
      }),
    ),
  ];
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
  shapes.forEach((s, i) => {
    for (let cx = Math.floor((s.x - s.r) / CELL); cx <= Math.floor((s.x + s.r) / CELL); cx++) {
      for (let cz = Math.floor((s.z - s.r) / CELL); cz <= Math.floor((s.z + s.r) / CELL); cz++) {
        const k = key(cx, cz);
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
    }
  });
  const stamp = new Uint32Array(shapes.length);
  let query = 0;

  return {
    ground,
    bound,
    shapeCount: shapes.length,
    near(x, z, r, visit) {
      query = (query + 1) >>> 0 || 1;
      for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) {
        for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++) {
          const list = cells.get(key(cx, cz));
          if (!list) continue;
          for (const i of list) {
            if (stamp[i] === query) continue;
            stamp[i] = query;
            visit(shapes[i]!);
          }
        }
      }
    },
  };
}

/**
 * How far to move a circle at (x, z) with radius `r` so it no longer
 * overlaps the shape's footprint; null if it doesn't overlap.
 */
export function pushOut(s: Shape, x: number, z: number, r: number): { x: number; z: number } | null {
  const dx = x - s.x;
  const dz = z - s.z;
  if (s.kind === 'cylinder') {
    const min = s.r + r;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return null;
    const d = Math.sqrt(d2);
    if (d < 1e-6) return { x: min, z: 0 };
    return { x: (dx / d) * (min - d), z: (dz / d) * (min - d) };
  }
  // Into box space (inverse of the y rotation).
  const lx = dx * s.cos - dz * s.sin;
  const lz = dx * s.sin + dz * s.cos;
  const cx = Math.max(-s.hx, Math.min(s.hx, lx));
  const cz = Math.max(-s.hz, Math.min(s.hz, lz));
  let px = lx - cx;
  let pz = lz - cz;
  const d2 = px * px + pz * pz;
  if (d2 >= r * r) return null;
  let mx: number;
  let mz: number;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    mx = (px / d) * (r - d);
    mz = (pz / d) * (r - d);
  } else {
    // Center inside the box: out through the nearest face.
    const ex = s.hx - Math.abs(lx);
    const ez = s.hz - Math.abs(lz);
    if (ex < ez) {
      mx = Math.sign(lx || 1) * (ex + r);
      mz = 0;
    } else {
      mx = 0;
      mz = Math.sign(lz || 1) * (ez + r);
    }
  }
  // Back to world space.
  px = mx * s.cos + mz * s.sin;
  pz = -mx * s.sin + mz * s.cos;
  return { x: px, z: pz };
}

/** Whether (x, z) lies within the shape's footprint grown by `margin`. */
export function overFootprint(s: Shape, x: number, z: number, margin: number): boolean {
  const dx = x - s.x;
  const dz = z - s.z;
  if (s.kind === 'cylinder') return dx * dx + dz * dz <= (s.r + margin) ** 2;
  const lx = dx * s.cos - dz * s.sin;
  const lz = dx * s.sin + dz * s.cos;
  return Math.abs(lx) <= s.hx + margin && Math.abs(lz) <= s.hz + margin;
}
