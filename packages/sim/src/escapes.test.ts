import { describe, expect, it } from 'vitest';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import {
  canLaunch,
  createEscapeState,
  inspectEscape,
  launchRemainingMs,
  matchOutcome,
  missingForRepair,
  remainingFaults,
  repairStep,
  rollFaults,
  startLaunch,
  abortLaunch,
  type EscapeRules,
  type EscapeState,
} from './escapes.ts';
import { addItem, createInventory } from './inventory.ts';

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

describe('repairs', () => {
  const needs = { parts: [{ item: 'battery', count: 1 }], tool: 'wrench', seconds: 2 } as const;
  const setup = () => {
    const state = inspectEscape(createEscapeState(rules, 7));
    const fault = state.faults[0]!.id;
    let inv = createInventory(6);
    inv = addItem(inv, { uid: 1, item: 'battery', size: 1 })!;
    inv = addItem(inv, { uid: 2, item: 'wrench', size: 1 })!;
    return { state, fault, inv };
  };

  it('lists what is missing, parts then tool', () => {
    expect(missingForRepair(createInventory(6), needs)).toEqual(['battery', 'wrench']);
    expect(missingForRepair(setup().inv, needs)).toEqual([]);
  });

  it('needs the site inspected and the parts and tool carried', () => {
    const { state, fault, inv } = setup();
    expect(repairStep(createEscapeState(rules, 7), inv, fault, needs, 100)).toMatchObject({ ok: false, reason: 'not_inspected' });
    expect(repairStep(state, createInventory(6), fault, needs, 100)).toMatchObject({ ok: false, reason: 'missing' });
    expect(repairStep(state, inv, 'nope', needs, 100)).toMatchObject({ ok: false, reason: 'no_such_fault' });
  });

  it('accumulates work, then fixes the fault and uses the parts but not the tool', () => {
    const { state, fault, inv } = setup();
    const half = repairStep(state, inv, fault, needs, 1000);
    if (!half.ok) throw new Error(half.reason);
    expect(half.done).toBe(false);
    expect(half.escape.faults[0]).toEqual({ id: fault, fixed: false, progressMs: 1000 });
    expect(half.inventory).toBe(inv);

    const full = repairStep(half.escape, half.inventory, fault, needs, 1500);
    if (!full.ok) throw new Error(full.reason);
    expect(full.done).toBe(true);
    expect(full.escape.faults[0]).toEqual({ id: fault, fixed: true, progressMs: 2000 });
    expect(full.inventory.entries.map((e) => e.item)).toEqual(['wrench']);
    expect(remainingFaults(full.escape)).toBe(state.faults.length - 1);
    expect(repairStep(full.escape, full.inventory, fault, needs, 100)).toMatchObject({ ok: false, reason: 'already_fixed' });
  });
});

describe('launch and outcome', () => {
  const fixedState = (): EscapeState => {
    const state = inspectEscape(createEscapeState(rules, 7));
    return { ...state, faults: state.faults.map((f) => ({ ...f, fixed: true })) };
  };

  it('launches only with every fault fixed', () => {
    const state = inspectEscape(createEscapeState(rules, 7));
    expect(canLaunch(state)).toBe(false);
    expect(startLaunch(state, 1000)).toBe(state);
    const launched = startLaunch(fixedState(), 1000);
    expect(launched.launchStartedMs).toBe(1000);
    expect(canLaunch(launched)).toBe(false);
    expect(launchRemainingMs(launched, 4000, 10_000)).toBe(7000);
  });

  it('aborts a launch, keeping the repairs, and can launch again', () => {
    const launched = startLaunch(fixedState(), 1000);
    const aborted = abortLaunch(launched);
    expect(aborted.launchStartedMs).toBeNull();
    expect(remainingFaults(aborted)).toBe(0);
    expect(matchOutcome(aborted, 60_000, 10_000)).toEqual({ kind: 'playing' });
    expect(startLaunch(aborted, 5000).launchStartedMs).toBe(5000);
    expect(abortLaunch(aborted)).toBe(aborted);
  });

  it('escapes at the end of the countdown, before 30:00', () => {
    const launched = startLaunch(fixedState(), 60_000);
    expect(matchOutcome(launched, 65_000, 10_000)).toEqual({ kind: 'playing' });
    expect(matchOutcome(launched, 70_000, 10_000)).toEqual({ kind: 'escaped', atMs: 70_000 });
  });

  it('loses at 30:00, even mid-countdown', () => {
    expect(matchOutcome(fixedState(), MATCH_DURATION_MS - 1, 10_000)).toEqual({ kind: 'playing' });
    expect(matchOutcome(fixedState(), MATCH_DURATION_MS, 10_000)).toEqual({ kind: 'lost' });
    const late = startLaunch(fixedState(), MATCH_DURATION_MS - 5000);
    expect(matchOutcome(late, MATCH_DURATION_MS, 10_000)).toEqual({ kind: 'lost' });
  });
});
