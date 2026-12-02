import { describe, expect, it } from 'vitest';
import { DEFAULT_EROSION, erode } from './erosion.ts';

/** A smooth cone: erosion should cut channels into it without blowing it up. */
function cone(res: number): Float32Array {
  const h = new Float32Array(res * res);
  const c = (res - 1) / 2;
  for (let z = 0; z < res; z++) {
    for (let x = 0; x < res; x++) {
      h[z * res + x] = Math.max(-5, 40 - Math.hypot(x - c, z - c) * 0.8);
    }
  }
  return h;
}

describe('erode', () => {
  const res = 101;
  const params = { ...DEFAULT_EROSION, droplets: 8000 };

  it('is deterministic per seed', () => {
    const a = cone(res);
    const b = cone(res);
    erode(a, res, 7, params);
    erode(b, res, 7, params);
    expect(a).toEqual(b);
    const c = cone(res);
    erode(c, res, 8, params);
    expect(c).not.toEqual(a);
  });

  it('roughens the surface but keeps its overall shape', () => {
    const before = cone(res);
    const after = cone(res);
    erode(after, res, 1, params);
    let changed = 0;
    let sum = 0;
    for (let i = 0; i < before.length; i++) {
      const d = Math.abs(after[i]! - before[i]!);
      if (d > 0.01) changed++;
      sum += d;
    }
    expect(changed).toBeGreaterThan(before.length * 0.2);
    expect(sum / before.length).toBeLessThan(5);
    const peak = (h: Float32Array) => h.reduce((m, v) => Math.max(m, v), -Infinity);
    expect(peak(after)).toBeGreaterThan(peak(before) - 6);
  });

  it('does nothing where no droplet can start', () => {
    const seabed = new Float32Array(res * res).fill(-5);
    erode(seabed, res, 1, params);
    expect(seabed.every((h) => h === -5)).toBe(true);
  });
});
