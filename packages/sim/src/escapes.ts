import { MATCH_DURATION_MS } from '@nearshore/shared';
import { createRng } from './rng.ts';
import { deriveSeed } from './noise.ts';
import { countItem, removeItems, type Inventory } from './inventory.ts';

/**
 * Escape state (§5.1): which faults are broken this match, how far each
 * repair has got, and the launch. The fault pool comes from content; the
 * match seed picks the faults, so every client and the server agree without
 * sending them. Pure and immutable, so the server can run it in Phase 4.
 */

/** What a repair takes: parts used up, a tool that isn't, and working time. */
export interface RepairNeeds {
  readonly parts: readonly { readonly item: string; readonly count: number }[];
  readonly tool?: string | undefined;
  readonly seconds: number;
}

/** Structural subset of a content escape definition. */
export interface EscapeRules {
  readonly id: string;
  readonly faultCount: readonly [number, number];
  readonly faults: readonly { readonly id: string; readonly repair?: RepairNeeds }[];
}

export interface FaultState {
  readonly id: string;
  readonly fixed: boolean;
  /** Repair work done so far, in ms (kept if the player stops partway). */
  readonly progressMs: number;
}

export interface EscapeState {
  readonly escape: string;
  /** This match's broken faults, in pool order. */
  readonly faults: readonly FaultState[];
  /** Whether the player has inspected the site and knows what's broken. */
  readonly inspected: boolean;
  /** Match time the launch countdown started, or null before launch. */
  readonly launchStartedMs: number | null;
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
    faults: rollFaults(rules, matchSeed).map((id) => ({ id, fixed: false, progressMs: 0 })),
    inspected: false,
    launchStartedMs: null,
  };
}

export function inspectEscape(state: EscapeState): EscapeState {
  return state.inspected ? state : { ...state, inspected: true };
}

export function remainingFaults(state: EscapeState): number {
  return state.faults.filter((f) => !f.fixed).length;
}

/** Item ids the inventory is short of for a repair (parts first, then the tool); empty = ready. */
export function missingForRepair(inv: Inventory, needs: RepairNeeds): string[] {
  const missing: string[] = [];
  for (const p of needs.parts) {
    const short = p.count - countItem(inv, p.item);
    for (let i = 0; i < short; i++) missing.push(p.item);
  }
  if (needs.tool && countItem(inv, needs.tool) === 0) missing.push(needs.tool);
  return missing;
}

export type RepairResult =
  | { readonly ok: true; readonly escape: EscapeState; readonly inventory: Inventory; readonly done: boolean }
  | { readonly ok: false; readonly reason: 'not_inspected' | 'no_such_fault' | 'already_fixed' | 'launching' | 'missing'; readonly missing?: string[] };

/**
 * One step of work on a fault: `dtMs` of holding the repair. Needs the site
 * inspected and the parts and tool in the inventory. When the work reaches
 * the repair time the fault is fixed and its parts are used up.
 */
export function repairStep(
  escape: EscapeState,
  inventory: Inventory,
  faultId: string,
  needs: RepairNeeds,
  dtMs: number,
): RepairResult {
  if (!escape.inspected) return { ok: false, reason: 'not_inspected' };
  if (escape.launchStartedMs !== null) return { ok: false, reason: 'launching' };
  const fault = escape.faults.find((f) => f.id === faultId);
  if (!fault) return { ok: false, reason: 'no_such_fault' };
  if (fault.fixed) return { ok: false, reason: 'already_fixed' };
  const missing = missingForRepair(inventory, needs);
  if (missing.length > 0) return { ok: false, reason: 'missing', missing };

  const totalMs = needs.seconds * 1000;
  const progressMs = Math.min(fault.progressMs + Math.max(0, dtMs), totalMs);
  const done = progressMs >= totalMs;
  let nextInventory = inventory;
  if (done) {
    const used = removeItems(inventory, needs.parts);
    if (!used) return { ok: false, reason: 'missing', missing: needs.parts.map((p) => p.item) };
    nextInventory = used;
  }
  const faults = escape.faults.map((f) => (f.id === faultId ? { id: f.id, fixed: done, progressMs } : f));
  return { ok: true, escape: { ...escape, faults }, inventory: nextInventory, done };
}

/** Every fault fixed, site inspected, not launched yet. */
export function canLaunch(state: EscapeState): boolean {
  return state.inspected && state.launchStartedMs === null && remainingFaults(state) === 0;
}

/** Starts the launch countdown at match time `elapsedMs`. Unchanged if the escape can't launch. */
export function startLaunch(state: EscapeState, elapsedMs: number): EscapeState {
  return canLaunch(state) ? { ...state, launchStartedMs: elapsedMs } : state;
}

/** Calls off a running launch (a `hold` launch whose player left the zone); the faults stay fixed. */
export function abortLaunch(state: EscapeState): EscapeState {
  return state.launchStartedMs === null ? state : { ...state, launchStartedMs: null };
}

/** Something that stops a countdown at a match time (lightning over a drone or balloon launch). */
export type LaunchHold = (ms: number) => boolean;

/** How finely a held countdown is sampled, ms. */
const HOLD_STEP_MS = 250;

/** Countdown time run between `fromMs` and `toMs`: all of it, less the time held. */
function countedMs(fromMs: number, toMs: number, held: LaunchHold | undefined): number {
  if (!held) return Math.max(0, toMs - fromMs);
  let counted = 0;
  for (let t = fromMs; t < toMs; t += HOLD_STEP_MS) if (!held(t)) counted += Math.min(HOLD_STEP_MS, toMs - t);
  return counted;
}

/** Match time the countdown reaches zero (later than start + countdown if it was held). */
export function liftoffAtMs(startMs: number, countdownMs: number, held?: LaunchHold): number {
  if (!held) return startMs + countdownMs;
  let left = countdownMs;
  let t = startMs;
  // Past the end of the match it no longer matters.
  while (left > 0 && t < MATCH_DURATION_MS + countdownMs) {
    if (!held(t)) left -= HOLD_STEP_MS;
    t += HOLD_STEP_MS;
  }
  return t + Math.min(0, left);
}

/** Ms left on the launch countdown (0 = lifted off), or null before launch. A held countdown stands still. */
export function launchRemainingMs(state: EscapeState, elapsedMs: number, countdownMs: number, held?: LaunchHold): number | null {
  if (state.launchStartedMs === null) return null;
  return Math.max(0, countdownMs - countedMs(state.launchStartedMs, elapsedMs, held));
}

export type MatchOutcome =
  | { readonly kind: 'playing' }
  /** Lifted off at `atMs` match time. */
  | { readonly kind: 'escaped'; readonly atMs: number }
  /** The world ended (30:00) with the player still on it. */
  | { readonly kind: 'lost' };

/**
 * Solo match outcome (§3.2): escape when the countdown reaches zero before
 * the world ends; lose at 30:00 otherwise (a countdown still running counts).
 */
export function matchOutcome(state: EscapeState, elapsedMs: number, countdownMs: number, held?: LaunchHold): MatchOutcome {
  if (state.launchStartedMs !== null) {
    const liftoff = liftoffAtMs(state.launchStartedMs, countdownMs, held);
    if (liftoff < MATCH_DURATION_MS && elapsedMs >= liftoff) return { kind: 'escaped', atMs: liftoff };
  }
  return elapsedMs >= MATCH_DURATION_MS ? { kind: 'lost' } : { kind: 'playing' };
}
