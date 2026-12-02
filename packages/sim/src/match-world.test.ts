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
  const escapes = [{ id: 'summit_space_station', site: 'summit', kind: 'rocket_pad' }] as const;
  const a = createMatchWorld(archipelago, sets, escapes);
  const station = a.sites[0]!;

  it('is the same from the same seed', () => {
    const b = createMatchWorld(archipelago, sets, escapes);
    expect(b.collision.shapeCount).toBe(a.collision.shapeCount);
    expect(b.sites[0]!.boxes).toEqual(station.boxes);
    expect(a.collision.shapeCount).toBeGreaterThan(station.boxes.length + station.cylinders.length);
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
    expect(station.spots.map((s) => s.id).sort()).toEqual(
      ['cable_tray', 'console', 'engine_bay', 'fuel_port', 'lift_gate', 'power_rack', 'pressure_valve', 'umbilical_winch'],
    );
  });
});
