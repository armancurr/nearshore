import { describe, expect, it } from 'vitest';
import { skyStateAt, virtualHour } from './day-night.ts';

const MIN = 60_000;

describe('day/night', () => {
  it('starts at dawn', () => {
    const s = skyStateAt(0);
    expect(s.morning).toBe(true);
    expect(s.twilight).toBeGreaterThan(0.3);
    expect(s.daylight).toBeLessThan(0.6);
  });

  it('is full day mid-way through the day phase', () => {
    const s = skyStateAt(5 * MIN);
    expect(s.daylight).toBe(1);
    expect(s.sunDir.y).toBeGreaterThan(0.6);
  });

  it('is night through the night phase and collapse', () => {
    for (const m of [11, 15, 19, 25, 30]) {
      expect(skyStateAt(m * MIN).daylight).toBe(0);
      expect(skyStateAt(m * MIN).moonDir.y).toBeGreaterThan(0);
    }
  });

  it('ramps the collapse factor only in the last 10 minutes', () => {
    expect(skyStateAt(19 * MIN).collapse).toBe(0);
    expect(skyStateAt(25 * MIN).collapse).toBeGreaterThan(0.2);
    expect(skyStateAt(30 * MIN).collapse).toBe(1);
  });

  it('keeps the virtual hour in 0–24 and moves forward', () => {
    let prev = -1;
    for (let m = 0; m <= 14; m++) {
      const h = virtualHour(m * MIN);
      expect(h).toBeGreaterThan(prev);
      prev = h;
    }
    expect(virtualHour(25 * MIN)).toBeGreaterThanOrEqual(0);
    expect(virtualHour(25 * MIN)).toBeLessThan(24);
  });
});
