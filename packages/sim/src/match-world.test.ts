import { describe, expect, it } from 'vitest';
import { createMatchWorld, spawnFor } from './match-world.ts';
import { generateArchipelago } from './archipelago.ts';

const layer = {
  models: ['tree'],
  density: 2,
  height: [2, 200] as const,
  maxSlopeDeg: 35,
  habitat: 'any' as const,
  scale: [0.8, 1.2] as const,
  sink: 0.1,
  trailClearance: 2.5,
  collider: { radius: 0.4, height: 4 },
};

describe('match world', () => {
  const archipelago = generateArchipelago(3);
  const sets = [{ id: 'jungle', layers: [layer] }];
  const a = createMatchWorld(archipelago, sets);

  it('is the same from the same seed', () => {
    const b = createMatchWorld(archipelago, sets);
    expect(b.collision.shapeCount).toBe(a.collision.shapeCount);
    expect(b.station.boxes).toEqual(a.station.boxes);
    expect(a.collision.shapeCount).toBeGreaterThan(a.station.boxes.length + a.station.cylinders.length);
  });

  it('spawns each seat at a trailhead, deterministically, and keeps trailheads clear', () => {
    expect(a.spawns.length).toBeGreaterThan(0);
    for (let seat = 0; seat < 8; seat++) expect(spawnFor(a.spawns, 9, seat)).toEqual(spawnFor(a.spawns, 9, seat));
    const s = spawnFor(a.spawns, 9, 0);
    let blocked = false;
    a.collision.near(s.x, s.z, 0.5, (shape) => {
      if (shape.kind === 'cylinder' && Math.hypot(shape.x - s.x, shape.z - s.z) < shape.r + 0.5) blocked = true;
    });
    expect(blocked).toBe(false);
  });

  it('has every station spot', () => {
    expect(a.station.spots.map((s) => s.id).sort()).toEqual(
      ['cable_tray', 'console', 'engine_bay', 'fuel_port', 'lift_gate', 'power_rack', 'pressure_valve', 'umbilical_winch'],
    );
  });
});
