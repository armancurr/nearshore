import { MATCH_DURATION_MS } from '@nearshore/shared';
import { clamp, deriveSeed, lerp, smoothstep } from './noise.ts';
import { createRng } from './rng.ts';

/**
 * Weather (§Phase 9): a seeded forecast for the 30-minute match that starts
 * calm and builds to a storm near the end: often a dawn fog bank, clouds
 * gathering, showers, a fog bank rolling in mid-match, then rain and
 * lightning with one lull. Pure, so the server and every client have the
 * same sky at the same match time. The client turns the numbers into
 * clouds, rain, fog and lightning; the sim uses them for the sea state and
 * for lightning holding a launch.
 */

export interface WeatherState {
  /** 0 clear .. 1 fully overcast. */
  readonly cloud: number;
  /** 0 dry .. 1 downpour. */
  readonly rain: number;
  /** 0 none .. 1 a thick fog bank. */
  readonly fog: number;
  /** 0 calm .. 1 full storm: lightning, rough sea. */
  readonly storm: number;
}

export interface Forecast {
  readonly seed: number;
  /** Weather at fixed match times, in order; `weatherAt` eases between them. */
  readonly keys: readonly { readonly ms: number; readonly state: WeatherState }[];
}

export interface LightningStrike {
  /** Match time of the flash. */
  readonly ms: number;
  readonly x: number;
  readonly z: number;
}

const MINUTE = 60_000;

export const WEATHER = {
  /** Minutes between forecast keys. */
  keyMinutes: 2.5,
  /** At this storm strength, lightning holds launches that need clear air (drones, balloons). */
  lightningHold: 0.62,
  /** Lightning only below this storm strength never strikes. */
  lightningFrom: 0.3,
  /** Chance of a strike per lightning slot at full storm, and the slot length. */
  strikeChance: 0.14,
  strikeSlotMs: 500,
  /** Wave steepness multiplier at full storm (on top of 1). */
  swellStorm: 1.3,
  /** Boat top speed lost at full storm, as a fraction. */
  boatStormSlowdown: 0.35,
} as const;

export function weatherForecast(seed: number): Forecast {
  const rng = createRng(deriveSeed(seed, 9700));
  const count = Math.round(30 / WEATHER.keyMinutes) + 1;
  const dawnFog = rng.next() < 0.6 ? 0.55 + rng.next() * 0.3 : 0;
  // A fog bank rolls in somewhere in the middle of the match.
  const bank = 4 + rng.int(0, 3);
  const bankFog = 0.6 + rng.next() * 0.3;
  // One lull in the late storm, so weather-held launches get a window.
  const lull = 9 + rng.int(0, 2);
  const keys: { ms: number; state: WeatherState }[] = [];
  for (let k = 0; k < count; k++) {
    const minute = k * WEATHER.keyMinutes;
    const build = smoothstep(4, 27, minute);
    const cloud = clamp(0.12 + 0.78 * build + (rng.next() - 0.5) * 0.3, 0, 1);
    // Showers once it's cloudy; steady rain in the storm.
    const shower = 0.3 + rng.next() * 0.9;
    let storm = clamp(smoothstep(19, 28, minute) * (0.8 + rng.next() * 0.35), 0, 1);
    if (k === lull) storm *= 0.35;
    const rain = clamp(Math.max((cloud - 0.45) * 1.7 * shower, storm * 0.95), 0, 1);
    let fog = 0;
    if (k === 0) fog = dawnFog;
    else if (k === 1) fog = dawnFog * 0.45;
    if (k === bank) fog = Math.max(fog, bankFog);
    if (Math.abs(k - bank) === 1) fog = Math.max(fog, bankFog * 0.4);
    // Rain brings its own murk.
    fog = Math.max(fog, rain * 0.3);
    keys.push({ ms: minute * MINUTE, state: { cloud: Math.max(cloud, storm), rain, fog, storm } });
  }
  return { seed, keys };
}

/** The weather at match time `ms` (eased between forecast keys). */
export function weatherAt(forecast: Forecast, ms: number): WeatherState {
  const { keys } = forecast;
  const t = clamp(ms, 0, MATCH_DURATION_MS);
  let i = 1;
  while (i < keys.length - 1 && keys[i]!.ms < t) i++;
  const a = keys[i - 1]!;
  const b = keys[i]!;
  const f = smoothstep(a.ms, b.ms, t);
  return {
    cloud: lerp(a.state.cloud, b.state.cloud, f),
    rain: lerp(a.state.rain, b.state.rain, f),
    fog: lerp(a.state.fog, b.state.fog, f),
    storm: lerp(a.state.storm, b.state.storm, f),
  };
}

/** Lightning holds weather-sensitive launches (drones, balloons) at this match time. */
export function lightningHolds(forecast: Forecast, ms: number): boolean {
  return weatherAt(forecast, ms).storm >= WEATHER.lightningHold;
}

/**
 * Strikes in [fromMs, toMs): each half-second slot rolls its own seeded
 * chance by the storm strength, so any window gives the same strikes on
 * every machine. Positions fall within `radius` of (cx, cz).
 */
export function lightningBetween(forecast: Forecast, fromMs: number, toMs: number, cx: number, cz: number, radius: number): LightningStrike[] {
  const out: LightningStrike[] = [];
  const slot = WEATHER.strikeSlotMs;
  // Every slot that overlaps the window; each slot's strike lands somewhere inside it.
  for (let s = Math.floor(fromMs / slot); s * slot < toMs; s++) {
    const storm = weatherAt(forecast, s * slot).storm;
    if (storm < WEATHER.lightningFrom) continue;
    const rng = createRng(deriveSeed(forecast.seed, 9800 + s));
    if (rng.next() > WEATHER.strikeChance * smoothstep(WEATHER.lightningFrom, 1, storm)) continue;
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * radius;
    const ms = s * slot + rng.next() * slot;
    if (ms >= fromMs && ms < toMs) out.push({ ms, x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
  }
  return out;
}

/** Wave steepness multiplier for the sea (1 calm). */
export function swellScale(w: WeatherState): number {
  return 1 + WEATHER.swellStorm * w.storm + 0.2 * w.rain;
}

/** Boat top speed multiplier in this weather (rough water slows hulls). */
export function boatSpeedScale(w: WeatherState): number {
  return 1 - WEATHER.boatStormSlowdown * w.storm;
}

/** A word for the HUD: what the sky is doing. */
export function weatherName(w: WeatherState): string {
  if (w.storm > 0.55) return 'Storm';
  if (w.fog > 0.5) return 'Fog';
  if (w.rain > 0.55) return 'Rain';
  if (w.rain > 0.2) return 'Showers';
  if (w.cloud > 0.6) return 'Overcast';
  if (w.cloud > 0.3) return 'Cloudy';
  return 'Clear';
}
