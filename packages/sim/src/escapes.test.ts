import { describe, expect, it } from 'vitest';
import { createEscapeState, inspectEscape, remainingFaults, rollFaults, type EscapeRules } from './escapes.ts';

const rules: EscapeRules = {
  id: 'test_escape',
  faultCount: [3, 5],
  faults: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => ({ id })),
};

describe('rollFaults', () => {
  it('is deterministic per match seed', () => {
    expect(rollFaults(rules, 42)).toEqual(rollFaults(rules, 42));
  });

  it('picks 3–5 distinct faults from the pool, in pool order', () => {
    const seen = new Set<string>();
    const counts = new Set<number>();
    for (let seed = 0; seed < 200; seed++) {
      const faults = rollFaults(rules, seed);
      counts.add(faults.length);
      expect(new Set(faults).size).toBe(faults.length);
      expect([...faults].sort()).toEqual(faults);
      for (const f of faults) seen.add(f);
    }
    expect([...counts].sort()).toEqual([3, 4, 5]);
    expect(seen.size).toBe(8);
  });

  it('varies with the seed and the escape', () => {
    const a = Array.from({ length: 20 }, (_, s) => rollFaults(rules, s).join());
    expect(new Set(a).size).toBeGreaterThan(10);
    expect(rollFaults({ ...rules, id: 'other' }, 1)).not.toEqual(rollFaults(rules, 1));
  });
});

describe('escape state', () => {
  it('starts uninspected with every rolled fault broken', () => {
    const state = createEscapeState(rules, 7);
    expect(state.inspected).toBe(false);
    expect(remainingFaults(state)).toBe(state.faults.length);
    expect(inspectEscape(state).inspected).toBe(true);
  });
});
