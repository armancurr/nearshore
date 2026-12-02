import { describe, expect, it } from 'vitest';
import { dropPosition, findInteractTarget, scatterLooseItems, type WorldItem } from './pickups.ts';
import { generateIsland } from './terrain.ts';

const at = (uid: number, x: number, z: number, y = 0): WorldItem => ({ uid, item: 'x', x, y, z, rotY: 0 });
const eye = { x: 0, y: 1.6, z: 0 };
const down = (pitch: number) => ({ x: 0, y: -Math.sin(pitch), z: -Math.cos(pitch) });

describe('findInteractTarget', () => {
  it('picks the item under the crosshair', () => {
    const pitch = Math.atan2(1.52, 1.5);
    const items = [at(1, 0, -1.5), at(2, 0.8, -1.5)];
    expect(findInteractTarget(eye, down(pitch), items)?.uid).toBe(1);
  });

  it('ignores items out of range or behind', () => {
    expect(findInteractTarget(eye, down(0.3), [at(1, 0, -4)])).toBeNull();
    expect(findInteractTarget(eye, down(0.6), [at(1, 0, 1.2)])).toBeNull();
  });

  it('ignores items well off the view ray', () => {
    expect(findInteractTarget(eye, { x: 0, y: 0, z: -1 }, [at(1, 0, -1.2)])).toBeNull();
  });
});

describe('dropPosition', () => {
  it('drops in front of the player, on the ground', () => {
    const p = dropPosition({ x: 0, y: 3, z: 0 }, 0, () => 2);
    expect(p.z).toBeLessThan(0);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBe(2);
  });
});

describe('scatterLooseItems', () => {
  const island = generateIsland(7);
  const pool = [
    { item: 'a', weight: 1 },
    { item: 'b', weight: 3 },
  ];
  const items = scatterLooseItems(island, { pool, count: 20, firstUid: 100 });

  it('is deterministic', () => {
    expect(scatterLooseItems(island, { pool, count: 20, firstUid: 100 })).toEqual(items);
  });

  it('places items on dry land, near trails, with unique uids', () => {
    expect(items.length).toBeGreaterThan(10);
    expect(new Set(items.map((i) => i.uid)).size).toBe(items.length);
    for (const it of items) {
      expect(it.uid).toBeGreaterThanOrEqual(100);
      expect(it.y).toBeGreaterThan(0.5);
      expect(it.y).toBeCloseTo(island.heightAt(it.x, it.z));
      expect(island.trailDistanceAt(it.x, it.z)).toBeLessThan(4);
    }
  });
});
