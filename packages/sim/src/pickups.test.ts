import { describe, expect, it } from 'vitest';
import { dropPosition, findInteractTarget, type WorldItem } from './pickups.ts';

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
