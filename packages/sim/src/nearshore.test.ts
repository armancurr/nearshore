import { describe, expect, it } from 'vitest';
import { generateArchipelago, ISLANDS, PARKED_ISLANDS } from './archipelago.ts';

/** Every island, parked ones too: these features need more than one island. */
const EVERY_ISLAND = [...ISLANDS, ...PARKED_ISLANDS];
import { NEARSHORE, nearshoreAt, nearshoreBay, nearshoreOrbit } from './nearshore.ts';

describe('the Nearshore', () => {
  const archipelago = generateArchipelago(3, EVERY_ISLAND);
  const orbit = nearshoreOrbit(archipelago);

  it('is the same for the same seed', () => {
    expect(nearshoreOrbit(generateArchipelago(3, EVERY_ISLAND))).toEqual(orbit);
    expect(nearshoreAt(orbit, 123_456)).toEqual(nearshoreAt(orbit, 123_456));
  });

  it('passes over every island within one loop', () => {
    for (const island of archipelago.islands) {
      let closest = Infinity;
      for (let t = 0; t < NEARSHORE.periodMs; t += 1000) {
        const p = nearshoreAt(orbit, t);
        closest = Math.min(closest, Math.hypot(p.x - island.terrain.center.x, p.z - island.terrain.center.z));
      }
      expect(closest, island.name).toBeLessThan(20);
    }
  });

  it('flies along its heading', () => {
    const a = nearshoreAt(orbit, 60_000);
    const b = nearshoreAt(orbit, 60_100);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    expect(-Math.sin(a.yaw)).toBeCloseTo(dx / len, 2);
    expect(-Math.cos(a.yaw)).toBeCloseTo(dz / len, 2);
  });

  it('keeps its bay under the hull', () => {
    const pose = nearshoreAt(orbit, 30_000);
    const bay = nearshoreBay(pose);
    expect(bay.y).toBeLessThan(pose.y);
    expect(Math.hypot(bay.x - pose.x, bay.z - pose.z)).toBeCloseTo(Math.hypot(NEARSHORE.bay.x, NEARSHORE.bay.z), 5);
  });
});
