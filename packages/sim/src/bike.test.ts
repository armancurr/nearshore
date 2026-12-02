import { describe, expect, it } from 'vitest';
import { generateArchipelago } from './archipelago.ts';
import { BIKE, createBike, dismountPoint, stepBike, type BikeInput, type BikeState } from './bike.ts';
import { createCollisionWorld, type Ground, type StaticCylinder } from './collision.ts';
import { createMatchWorld } from './match-world.ts';
import { SEA_LEVEL } from './terrain.ts';

const dt = 1 / 60;
const BASE = SEA_LEVEL + 5;

/** A test world: ground from `height`, slope worked out numerically. */
function world(height: (x: number, z: number) => number, cylinders: StaticCylinder[] = []) {
  const ground: Ground = {
    heightAt: height,
    slopeAt: (x, z) => {
      const e = 0.5;
      const gx = (height(x + e, z) - height(x - e, z)) / (2 * e);
      const gz = (height(x, z + e) - height(x, z - e)) / (2 * e);
      return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
    },
  };
  return createCollisionWorld(ground, 1000, cylinders, []);
}

function ride(w: ReturnType<typeof world>, b: BikeState, input: BikeInput, seconds: number, each?: (b: BikeState) => void): BikeState {
  for (let i = 0; i < seconds / dt; i++) {
    b = stepBike(w, b, input, dt);
    each?.(b);
  }
  return b;
}

describe('dirt bike', () => {
  const flat = world(() => BASE);
  // Heading −z (yaw 0).
  const start = createBike(0, BASE, 0, 0);

  it('full throttle on the flat reaches top speed in a straight line', () => {
    const b = ride(flat, start, { throttle: 1, steer: 0 }, 8);
    expect(b.speed).toBeGreaterThan(BIKE.maxSpeed * 0.95);
    expect(b.yaw).toBe(0);
    expect(b.x).toBeCloseTo(0, 6);
    expect(b.z).toBeLessThan(-60);
    expect(b.y).toBe(BASE);
    expect(b.grounded).toBe(true);
  });

  it('steers right for positive steer, tighter when slow', () => {
    const slow = ride(flat, { ...start, speed: 4 }, { throttle: 0.25, steer: 1 }, 1);
    const fast = ride(flat, { ...start, speed: 15 }, { throttle: 1, steer: 1 }, 1);
    expect(slow.yaw).toBeLessThan(0);
    expect(fast.yaw).toBeLessThan(0);
    // The fast bike covers more ground per radian: a wider turn.
    const radius = (b: BikeState) => Math.hypot(b.x, b.z) / Math.abs(b.yaw);
    expect(radius(fast)).toBeGreaterThan(radius(slow) * 1.5);
  });

  it('coasts and brakes to a stop', () => {
    const coasted = ride(flat, { ...start, speed: 12 }, { throttle: 0, steer: 0 }, 30);
    expect(coasted.speed).toBe(0);
    let stopAt = 0;
    ride(flat, { ...start, speed: 15 }, { throttle: -1, steer: 0 }, 3, (b) => {
      if (stopAt === 0 && b.speed <= 0) stopAt = -b.z;
    });
    expect(stopAt).toBeGreaterThan(5);
    expect(stopAt).toBeLessThan(15);
  });

  it('stops against a tree instead of going through it', () => {
    const tree = { x: 0, y: BASE, z: -20, radius: 0.4, height: 8 };
    const w = world(() => BASE, [tree]);
    const b = ride(w, start, { throttle: 1, steer: 0 }, 6, (b) => {
      // Front wheel never inside the trunk.
      const front = b.z - BIKE.wheelbase / 2;
      expect(Math.hypot(b.x, front - tree.z)).toBeGreaterThan(tree.radius + BIKE.wheelRadius - 0.05);
    });
    expect(b.z).toBeGreaterThan(tree.z);
    expect(Math.abs(b.speed)).toBeLessThan(2);
  });

  it('slides past a trunk it only clips', () => {
    const w = world(() => BASE, [{ x: 0.75, y: BASE, z: -20, radius: 0.4, height: 8 }]);
    const b = ride(w, start, { throttle: 1, steer: 0 }, 6);
    expect(b.z).toBeLessThan(-40);
  });

  it('climbs a gentle hill, slower, and stops at a cliff', () => {
    const gentle = world((_x, z) => BASE + Math.max(0, -z - 10) * Math.tan((14 * Math.PI) / 180));
    const up = ride(gentle, start, { throttle: 1, steer: 0 }, 8);
    expect(up.z).toBeLessThan(-40);
    expect(up.y).toBeGreaterThan(BASE + 5);
    const level = ride(flat, start, { throttle: 1, steer: 0 }, 8);
    expect(up.z).toBeGreaterThan(level.z);

    const cliff = world((_x, z) => BASE + Math.max(0, -z - 10) * Math.tan((60 * Math.PI) / 180));
    const stuck = ride(cliff, start, { throttle: 1, steer: 0 }, 6);
    expect(stuck.z).toBeGreaterThan(-11);
    expect(stuck.y).toBeLessThan(BASE + 1);
  });

  it('leaves the ground over a crest at speed and lands', () => {
    // A ramp up to a ledge, then a drop.
    const ramp = world((_x, z) => {
      const d = -z;
      if (d < 20) return BASE;
      if (d < 26) return BASE + (d - 20) * 0.35;
      return BASE;
    });
    let air = 0;
    let landed = false;
    ride(ramp, { ...start, speed: 15 }, { throttle: 1, steer: 0 }, 4, (b) => {
      if (!b.grounded) air++;
      else if (air > 0) landed = true;
      expect(b.y).toBeGreaterThanOrEqual(BASE - 1e-9);
    });
    expect(air * dt).toBeGreaterThan(0.2);
    expect(landed).toBe(true);
  });

  it('fords the shallows but not deep water', () => {
    // The ground slopes into the sea ahead.
    const beach = world((_x, z) => SEA_LEVEL + 1 + z * 0.1);
    const b = ride(beach, createBike(0, SEA_LEVEL + 1, 0, 0), { throttle: 1, steer: 0 }, 10);
    const depth = SEA_LEVEL - beach.ground.heightAt(b.x, b.z);
    expect(depth).toBeGreaterThan(0);
    expect(depth).toBeLessThanOrEqual(BIKE.wadeDepth + 0.05);
  });

  it('puts the rider down beside the bike', () => {
    const p = dismountPoint(flat, start);
    expect(p.y).toBeCloseTo(BASE, 5);
    expect(Math.hypot(p.x, p.z)).toBeGreaterThan(0.8);
    expect(Math.hypot(p.x, p.z)).toBeLessThan(2);
  });
});

describe('parked bikes', () => {
  for (const seed of [1, 2, 3]) {
    const w = createMatchWorld(generateArchipelago(seed), [{ id: 'jungle', layers: [] }]);
    it(`seed ${seed}: every island has a bike on dry, gentle ground by a trailhead or its pier`, () => {
      for (const m of w.marinas) {
        const bike = m.bike;
        expect(bike).not.toBeNull();
        if (!bike) continue;
        expect(bike.y).toBeGreaterThan(SEA_LEVEL + 0.3);
        expect(w.archipelago.slopeAt(bike.x, bike.z)).toBeLessThan(18);
        // By a trailhead, clear of where players land on it, or else behind the pier.
        const head = Math.min(...w.spawns.map((sp) => Math.hypot(sp.x - bike.x, sp.z - bike.z)));
        expect(head).toBeGreaterThan(3.5);
        expect(head < 9 || Math.hypot(bike.x - m.layout.foot.x, bike.z - m.layout.foot.z) < 14).toBe(true);
        // Nothing solid in the way of riding off.
        const after = ride(w.collision, bike, { throttle: 0.4, steer: 0 }, 1);
        expect(Math.hypot(after.x - bike.x, after.z - bike.z)).toBeGreaterThan(1);
      }
    });
  }
});
