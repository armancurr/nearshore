import { MATCH_DURATION_MS } from '@nearshore/shared';

/** Match phases from the timeline in §3.2. */
export type MatchPhase = 'day' | 'night' | 'collapse' | 'ended';

const MINUTE = 60 * 1000;

export const PHASE_STARTS_MS = {
  day: 0,
  night: 10 * MINUTE,
  collapse: 20 * MINUTE,
  ended: MATCH_DURATION_MS,
} as const satisfies Record<MatchPhase, number>;

export function matchPhaseAt(elapsedMs: number): MatchPhase {
  if (elapsedMs >= PHASE_STARTS_MS.ended) return 'ended';
  if (elapsedMs >= PHASE_STARTS_MS.collapse) return 'collapse';
  if (elapsedMs >= PHASE_STARTS_MS.night) return 'night';
  return 'day';
}

export function remainingMs(elapsedMs: number): number {
  return Math.max(0, MATCH_DURATION_MS - elapsedMs);
}

/** Formats milliseconds as M:SS for the HUD clock. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
