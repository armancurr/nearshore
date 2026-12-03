/** Run-up phase shared by the waterline and the wet band it leaves on the sand. */
export const COASTAL_SURFACE_GLSL = /* glsl */ `
  float shoreRunup(vec2 xz, float seconds, float swell) {
    float longWave = sin(dot(xz, vec2(0.17, 0.10)) - seconds * 1.28);
    float shortWave = sin(dot(xz, vec2(0.27, -0.42)) - seconds * 2.35 + longWave * 0.45);
    return (0.135 * longWave + 0.028 * shortWave) * clamp(swell, 0.7, 1.65);
  }

  // In a positive-depth coordinate this phase moves toward shallower water.
  float shoreBreaker(vec2 xz, float depth, float seconds, float swell) {
    float group = 0.52 + 0.48 * sin(dot(xz, vec2(0.061, -0.044)) - seconds * 0.42);
    float phase = depth * 2.15 + seconds * 1.75 + shoreRunup(xz, seconds, 1.0) * 5.0;
    float wave = sin(phase);
    float shoaling = smoothstep(0.12, 1.2, depth) * (1.0 - smoothstep(2.8, 7.0, depth));
    return (wave + 0.19 * (wave * wave - 0.5)) * (0.055 + group * 0.125) * shoaling * clamp(swell, 0.7, 1.75);
  }
`;
export function shoreRunup(x: number, z: number, seconds: number, swell: number): number {
  const longWave = Math.sin(x * 0.17 + z * 0.1 - seconds * 1.28);
  const shortWave = Math.sin(x * 0.27 - z * 0.42 - seconds * 2.35 + longWave * 0.45);
  return (0.135 * longWave + 0.028 * shortWave) * Math.min(1.65, Math.max(0.7, swell));
}

export function shoreBreaker(x: number, z: number, depth: number, seconds: number, swell: number): number {
  const group = 0.52 + 0.48 * Math.sin(x * 0.061 - z * 0.044 - seconds * 0.42);
  const phase = depth * 2.15 + seconds * 1.75 + shoreRunup(x, z, seconds, 1) * 5;
  const wave = Math.sin(phase);
  const smooth = (a: number, b: number) => {
    const t = Math.max(0, Math.min(1, (depth - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const shoaling = smooth(0.12, 1.2) * (1 - smooth(2.8, 7));
  return (wave + 0.19 * (wave * wave - 0.5)) * (0.055 + group * 0.125) * shoaling * Math.min(1.75, Math.max(0.7, swell));
}
/** First elevation where beach grass can root, in meters above sea level. */
export const BEACH_GRASS_START = 3.35;
