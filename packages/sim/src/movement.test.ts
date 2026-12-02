import { describe, expect, it } from 'vitest';
import { approach, moveMode, PLAYER_MOVEMENT, speedFor, wishVelocity } from './movement.ts';

describe('wishVelocity', () => {
  it('moves forward along -z at yaw 0', () => {
    const v = wishVelocity({ x: 0, y: 1 }, 0, 5);
    expect(v.x).toBeCloseTo(0);
    expect(v.z).toBeCloseTo(-5);
  });

  it('strafes right along +x at yaw 0', () => {
    const v = wishVelocity({ x: 1, y: 0 }, 0, 5);
    expect(v.x).toBeCloseTo(5);
    expect(v.z).toBeCloseTo(0);
  });

  it('rotates with yaw (90° left turn faces -x)', () => {
    const v = wishVelocity({ x: 0, y: 1 }, Math.PI / 2, 5);
    expect(v.x).toBeCloseTo(-5);
    expect(v.z).toBeCloseTo(0);
  });

  it('never makes diagonals faster', () => {
    const v = wishVelocity({ x: 1, y: 1 }, 0.3, 5);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(5);
  });

  it('keeps analog input below full speed', () => {
    const v = wishVelocity({ x: 0, y: 0.5 }, 0, 5);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(2.5);
  });
});

describe('approach', () => {
  it('steps toward the target and stops on it', () => {
    expect(approach({ x: 0, z: 0 }, { x: 10, z: 0 }, 3)).toEqual({ x: 3, z: 0 });
    expect(approach({ x: 9, z: 0 }, { x: 10, z: 0 }, 3)).toEqual({ x: 10, z: 0 });
  });
});

describe('moveMode', () => {
  it('sprints only when moving forward on land', () => {
    expect(moveMode(2, true, true)).toBe('sprint');
    expect(moveMode(2, true, false)).toBe('walk');
    expect(moveMode(-PLAYER_MOVEMENT.swimDepth - 0.1, true, true)).toBe('swim');
    expect(speedFor('swim')).toBeLessThan(speedFor('walk'));
    expect(speedFor('sprint')).toBeGreaterThan(speedFor('walk'));
  });
});
