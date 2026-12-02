import { PHASE_STARTS_MS } from './match-clock.ts';
import { clamp, lerp, smoothstep } from './noise.ts';
import type { Vec3 } from './terrain.ts';

/**
 * Day/night on the 30-minute match clock (§3.2, §5.5). Pure numbers only: the
 * client turns these into colors from the palette; the server will use
 * `daylight` for solar-powered systems and night-only clues.
 */

const MINUTE = 60_000;

/** Match minute → virtual hour of day. Dawn at the start, night from ~10 min. */
const HOUR_KEYS: readonly (readonly [minute: number, hour: number])[] = [
  [0, 5.6],
  [9, 17.6],
  [12, 21],
  [20, 26.5],
  [30, 29],
];

export interface SkyState {
  /** Virtual hour of day, 0–24. */
  hour: number;
  /** Unit vector pointing at the sun. Below the horizon when y < 0. */
  sunDir: Vec3;
  /** Unit vector pointing at the moon (opposite the sun). */
  moonDir: Vec3;
  /** 0 at night, 1 in full day. */
  daylight: number;
  /** 1 when the sun sits on the horizon (dawn/dusk glow), 0 otherwise. */
  twilight: number;
  /** True before noon, so twilight reads as dawn instead of dusk. */
  morning: boolean;
  /** 0 before the collapse phase, ramping to 1 at the end of the match. */
  collapse: number;
}

export function virtualHour(elapsedMs: number): number {
  const minute = clamp(elapsedMs / MINUTE, 0, 30);
  for (let i = 1; i < HOUR_KEYS.length; i++) {
    const [m1, h1] = HOUR_KEYS[i]!;
    if (minute <= m1) {
      const [m0, h0] = HOUR_KEYS[i - 1]!;
      return lerp(h0, h1, (minute - m0) / (m1 - m0)) % 24;
    }
  }
  return HOUR_KEYS[HOUR_KEYS.length - 1]![1] % 24;
}

/** Sun direction for an hour of day: rises in +x (east), arcs through the south (+z), sets in -x. */
export function sunDirection(hour: number): Vec3 {
  const theta = ((hour - 6) / 12) * Math.PI;
  const x = Math.cos(theta);
  const y = Math.sin(theta) * 0.88;
  const z = Math.sin(theta) * 0.35 + 0.25;
  const len = Math.hypot(x, y, z);
  return { x: x / len, y: y / len, z: z / len };
}

export function skyStateAt(elapsedMs: number): SkyState {
  const hour = virtualHour(elapsedMs);
  const sunDir = sunDirection(hour);
  const collapseStart = PHASE_STARTS_MS.collapse;
  return {
    hour,
    sunDir,
    moonDir: { x: -sunDir.x, y: -sunDir.y, z: -sunDir.z },
    daylight: smoothstep(-0.1, 0.2, sunDir.y),
    twilight: Math.exp(-((sunDir.y / 0.13) ** 2)),
    morning: hour < 12,
    collapse: smoothstep(collapseStart, PHASE_STARTS_MS.ended, elapsedMs),
  };
}
