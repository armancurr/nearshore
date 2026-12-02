import { describe, expect, it } from 'vitest';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import { createEscapeState, launchRemainingMs, liftoffAtMs, matchOutcome, startLaunch } from './escapes.ts';
import { lightningBetween, lightningHolds, weatherAt, weatherForecast, WEATHER } from './weather.ts';

const MINUTE = 60_000;

describe('weather', () => {
  for (const seed of [1, 2, 3, 7, 42]) {
    const forecast = weatherForecast(seed);

    it(`starts calm and ends in a storm (seed ${seed})`, () => {
      const start = weatherAt(forecast, 0);
      const end = weatherAt(forecast, 29 * MINUTE);
      expect(start.storm).toBe(0);
      expect(start.rain).toBeLessThan(0.3);
      expect(end.storm).toBeGreaterThan(WEATHER.lightningHold);
      expect(end.rain).toBeGreaterThan(0.6);
      expect(end.cloud).toBeGreaterThan(0.8);
    });

    it(`leaves a lull in the storm for weather-held launches (seed ${seed})`, () => {
      // Somewhere in the stormy stretch, lightning stops holding for a while.
      let clear = 0;
      for (let ms = 20 * MINUTE; ms < 29 * MINUTE; ms += 1000) if (!lightningHolds(forecast, ms)) clear++;
      expect(clear).toBeGreaterThan(30);
    });

    it(`keeps every value in 0..1 and eases between keys (seed ${seed})`, () => {
      let last = weatherAt(forecast, 0);
      for (let ms = 0; ms <= MATCH_DURATION_MS; ms += 5000) {
        const w = weatherAt(forecast, ms);
        for (const v of [w.cloud, w.rain, w.fog, w.storm]) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        expect(Math.abs(w.storm - last.storm)).toBeLessThan(0.15);
        last = w;
      }
    });
  }

  it('is the same for the same seed and differs between seeds', () => {
    expect(weatherForecast(5)).toEqual(weatherForecast(5));
    expect(weatherForecast(5)).not.toEqual(weatherForecast(6));
  });

  it('strikes lightning only in the storm, the same for any window split', () => {
    const forecast = weatherForecast(3);
    expect(lightningBetween(forecast, 0, 10 * MINUTE, 0, 0, 500)).toEqual([]);
    const whole = lightningBetween(forecast, 24 * MINUTE, 26 * MINUTE, 0, 0, 500);
    const halves = [
      ...lightningBetween(forecast, 24 * MINUTE, 25 * MINUTE, 0, 0, 500),
      ...lightningBetween(forecast, 25 * MINUTE, 26 * MINUTE, 0, 0, 500),
    ];
    expect(whole.length).toBeGreaterThan(3);
    expect(halves).toEqual(whole);
    // Frame-sized windows see the same strikes as one long window.
    const frames = [];
    for (let ms = 24 * MINUTE; ms < 26 * MINUTE; ms += 16) frames.push(...lightningBetween(forecast, ms, Math.min(ms + 16, 26 * MINUTE), 0, 0, 500));
    expect(frames).toEqual(whole);
    for (const s of whole) expect(Math.hypot(s.x, s.z)).toBeLessThanOrEqual(500);
  });
});

describe('held launches', () => {
  const rules = { id: 'x', faults: [], faultCount: [0, 0] as const };
  const held = (ms: number) => ms >= 5000 && ms < 8000;

  it('stands the countdown still while held', () => {
    const state = startLaunch({ ...createEscapeState(rules, 1), inspected: true }, 0);
    expect(launchRemainingMs(state, 4000, 10_000, held)).toBe(6000);
    expect(launchRemainingMs(state, 7000, 10_000, held)).toBe(5000);
    expect(launchRemainingMs(state, 9000, 10_000, held)).toBe(4000);
    expect(liftoffAtMs(0, 10_000, held)).toBe(13_000);
    expect(liftoffAtMs(0, 10_000)).toBe(10_000);
    expect(matchOutcome(state, 12_000, 10_000, held)).toEqual({ kind: 'playing' });
    expect(matchOutcome(state, 13_000, 10_000, held)).toEqual({ kind: 'escaped', atMs: 13_000 });
  });
});
