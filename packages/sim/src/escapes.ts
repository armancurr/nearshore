import { createRng } from './rng.ts';
import { deriveSeed } from './noise.ts';

/**
 * Escape state (§5.1): which faults are broken this match and which are
 * fixed. The fault pool comes from content; the match seed picks the faults,
 * so every client and the server agree without sending them.
 */

/** Structural subset of a content escape definition. */
export interface EscapeRules {
  readonly id: string;
  readonly faultCount: readonly [number, number];
  readonly faults: readonly { readonly id: string }[];
}

export interface FaultState {
  readonly id: string;
  readonly fixed: boolean;
}

export interface EscapeState {
  readonly escape: string;
  /** This match's broken faults, in pool order. */
  readonly faults: readonly FaultState[];
  /** Whether the player has inspected the site and knows what's broken. */
  readonly inspected: boolean;
}

/** FNV-1a, so string ids can salt seeds. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Picks this match's faults: a count in `faultCount`, chosen without repeats. Same seed → same faults. */
export function rollFaults(rules: EscapeRules, matchSeed: number): string[] {
  const rng = createRng(deriveSeed(matchSeed, hashId(rules.id)));
  const [min, max] = rules.faultCount;
  const count = Math.min(rng.int(min, max), rules.faults.length);
  const ids = rules.faults.map((f) => f.id);
  // Partial Fisher–Yates: the first `count` entries are the pick.
  for (let i = 0; i < count; i++) {
    const j = rng.int(i, ids.length - 1);
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  const picked = new Set(ids.slice(0, count));
  return rules.faults.map((f) => f.id).filter((id) => picked.has(id));
}

export function createEscapeState(rules: EscapeRules, matchSeed: number): EscapeState {
  return {
    escape: rules.id,
    faults: rollFaults(rules, matchSeed).map((id) => ({ id, fixed: false })),
    inspected: false,
  };
}

export function inspectEscape(state: EscapeState): EscapeState {
  return state.inspected ? state : { ...state, inspected: true };
}

export function remainingFaults(state: EscapeState): number {
  return state.faults.filter((f) => !f.fixed).length;
}
