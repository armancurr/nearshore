import { describe, expect, it } from 'vitest';
import { CHARACTER_STEP, createCharacter, stepCharacter, type CharacterInput, type CharacterState } from './character.ts';
import { createCollisionWorld, pushOut, type StaticBox, type StaticCylinder } from './collision.ts';
import { PLAYER_MOVEMENT } from './movement.ts';
import { SEA_LEVEL } from './terrain.ts';

const flat = { heightAt: () => 10, slopeAt: () => 0 };
const world = (cylinders: StaticCylinder[] = [], boxes: StaticBox[] = []) => createCollisionWorld(flat, 100, cylinders, boxes);
const idle: CharacterInput = { mx: 0, my: 0, yaw: 0, sprint: false, jump: false };
const forward: CharacterInput = { ...idle, my: 1 };

function run(w: ReturnType<typeof world>, s: CharacterState, input: CharacterInput, steps: number): CharacterState {
  for (let i = 0; i < steps; i++) s = stepCharacter(w, s, input, CHARACTER_STEP);
  return s;
}

describe('stepCharacter', () => {
  it('lands on the ground and walks forward (-z) at walk speed', () => {
    const w = world();
    let s = run(w, createCharacter(0, 10, 0), idle, 30);
    expect(s.grounded).toBe(true);
    expect(s.y).toBe(10);
    s = run(w, s, forward, 60);
    expect(s.z).toBeLessThan(-3.5);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(PLAYER_MOVEMENT.walkSpeed, 5);
  });

  it('is deterministic', () => {
    const w = world([{ x: 0, y: 10, z: -3, radius: 0.5, height: 4 }]);
    const a = run(w, createCharacter(0.2, 10, 0), { ...forward, sprint: true, yaw: 0.3 }, 120);
    const b = run(w, createCharacter(0.2, 10, 0), { ...forward, sprint: true, yaw: 0.3 }, 120);
    expect(a).toEqual(b);
  });

  it('is stopped by a trunk', () => {
    const w = world([{ x: 0, y: 10, z: -3, radius: 0.5, height: 4 }]);
    const s = run(w, run(w, createCharacter(0, 10, 0), idle, 10), forward, 120);
    expect(s.z).toBeGreaterThanOrEqual(-3 + 0.5 + PLAYER_MOVEMENT.radius - 1e-6);
  });

  it('walks onto a low platform but not through a wall (rotated boxes too)', () => {
    const step: StaticBox = { x: 0, y: 10.15, z: -5, hx: 2, hy: 0.15, hz: 2, rotY: 0.4 };
    const wall: StaticBox = { x: 0, y: 11.5, z: -5, hx: 2, hy: 1.5, hz: 0.1, rotY: 0.4 };
    const onStep = run(world([], [step]), createCharacter(0, 10, 0), forward, 90);
    expect(onStep.y).toBeCloseTo(10.3, 5);
    const atWall = run(world([], [wall]), createCharacter(0, 10, 0), forward, 120);
    expect(atWall.z).toBeGreaterThan(-5);
    expect(atWall.y).toBe(10);
  });

  it('jumps and comes back down', () => {
    const w = world();
    let s = run(w, createCharacter(0, 10, 0), idle, 10);
    s = stepCharacter(w, s, { ...idle, jump: true }, CHARACTER_STEP);
    expect(s.grounded).toBe(false);
    s = run(w, s, idle, 10);
    expect(s.y).toBeGreaterThan(10.5);
    s = run(w, s, idle, 60);
    expect(s.grounded).toBe(true);
    expect(s.y).toBe(10);
  });

  it('ignores junk input', () => {
    const w = world();
    const s = run(w, createCharacter(0, 10, 0), { mx: Number.NaN, my: 50, yaw: Infinity, sprint: false, jump: false }, 60);
    expect(Math.hypot(s.vx, s.vz)).toBeLessThanOrEqual(PLAYER_MOVEMENT.walkSpeed + 1e-9);
  });

  it('loses sprint speed in waist-deep water and transitions smoothly to swimming', () => {
    const depth = SEA_LEVEL - 0.8;
    const shallows = createCollisionWorld({ ...flat, heightAt: () => depth }, 100, [], []);
    const s = run(shallows, createCharacter(0, depth, 0), { ...forward, sprint: true }, 60);
    const speed = Math.hypot(s.vx, s.vz);
    expect(speed).toBeGreaterThan(PLAYER_MOVEMENT.swimSpeed);
    expect(speed).toBeLessThan(PLAYER_MOVEMENT.sprintSpeed * 0.6);

    const deep = createCollisionWorld({ ...flat, heightAt: () => SEA_LEVEL - 5 }, 100, [], []);
    const falling: CharacterState = { ...s, y: SEA_LEVEL - 1.25, vy: -3, grounded: false };
    const entry = stepCharacter(deep, falling, forward, CHARACTER_STEP);
    expect(entry.mode).toBe('swim');
    expect(entry.vy).toBeLessThan(-2);
    expect(entry.vz).toBeGreaterThan(s.vz);
    const floating = run(deep, entry, idle, 180);
    expect(floating.y).toBeCloseTo(SEA_LEVEL - PLAYER_MOVEMENT.floatDepth, 3);
    expect(floating.vy).toBeCloseTo(0, 3);
  });

  it('leaves the water up a beach and stays in the water at a steep bank', () => {
    const start: CharacterState = {
      ...createCharacter(0, 0, 0),
      y: SEA_LEVEL - PLAYER_MOVEMENT.floatDepth,
      mode: 'swim',
    };
    const beach = createCollisionWorld({
      heightAt: (_x, z) => SEA_LEVEL + Math.min(0.5, -2 - z * 0.35),
      slopeAt: () => 20,
    }, 100, [], []);
    expect(run(beach, start, forward, 240)).toMatchObject({ mode: 'walk', grounded: true });

    const bank = createCollisionWorld({
      heightAt: (_x, z) => SEA_LEVEL + (z < -2 ? 1 : -5),
      slopeAt: () => 89,
    }, 100, [], []);
    const blocked = run(bank, start, forward, 240);
    expect(blocked.z).toBeGreaterThanOrEqual(-2);
    expect(blocked.mode).toBe('swim');
  });

  it("can't climb a cliff by jumping at it over and over", () => {
    // A 72° face rising toward -z from z = -1.
    const cliff = createCollisionWorld({
      heightAt: (_x, z) => 10 + Math.max(0, -1 - z) * 3,
      slopeAt: (_x, z) => (z < -1 ? 72 : 0),
    }, 100, [], []);
    let s = run(cliff, createCharacter(0, 10, 0), idle, 10);
    for (let i = 0; i < 20; i++) {
      s = stepCharacter(cliff, s, { ...forward, sprint: true, jump: true }, CHARACTER_STEP);
      s = run(cliff, s, { ...forward, sprint: true }, 40);
    }
    expect(s.y).toBeLessThan(10.5);
    expect(s.z).toBeGreaterThan(-1.5);
  });
});

describe('pushOut', () => {
  it('moves a circle out of a rotated box along the nearest face', () => {
    const w = createCollisionWorld(flat, 100, [], [{ x: 0, y: 0, z: 0, hx: 1, hy: 1, hz: 0.1, rotY: Math.PI / 2 }]);
    let shape: Parameters<typeof pushOut>[0] | null = null;
    w.near(0, 0, 1, (s) => (shape = s));
    // Rotated 90°: the thin side now faces ±x.
    const push = pushOut(shape!, 0.2, 0, 0.35);
    expect(push!.x).toBeCloseTo(0.25, 6);
    expect(push!.z).toBeCloseTo(0, 6);
  });
});
