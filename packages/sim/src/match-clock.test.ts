import { describe, expect, it } from 'vitest';
import { formatClock, matchPhaseAt, remainingMs } from './match-clock.ts';

const MIN = 60_000;

describe('match clock', () => {
  it('follows the §3.2 timeline', () => {
    expect(matchPhaseAt(0)).toBe('day');
    expect(matchPhaseAt(10 * MIN - 1)).toBe('day');
    expect(matchPhaseAt(10 * MIN)).toBe('night');
    expect(matchPhaseAt(20 * MIN)).toBe('collapse');
    expect(matchPhaseAt(30 * MIN)).toBe('ended');
  });

  it('counts down and clamps at zero', () => {
    expect(remainingMs(0)).toBe(30 * MIN);
    expect(remainingMs(31 * MIN)).toBe(0);
  });

  it('formats M:SS', () => {
    expect(formatClock(30 * MIN)).toBe('30:00');
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(-5)).toBe('0:00');
  });
});
