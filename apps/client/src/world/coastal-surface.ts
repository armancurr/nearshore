/** Run-up phase shared by the waterline and the wet band it leaves on the sand. */
export const COASTAL_SURFACE_GLSL = /* glsl */ `
  float shoreRunup(vec2 xz, float seconds, float swell) {
    float longWave = sin(dot(xz, vec2(0.38, 0.24)) - seconds * 1.65);
    float shortWave = sin(dot(xz, vec2(0.17, -0.61)) - seconds * 2.8 + longWave * 0.45);
    return (0.085 * longWave + 0.035 * shortWave) * clamp(swell, 0.7, 2.0);
  }
`;
export function shoreRunup(x: number, z: number, seconds: number, swell: number): number {
  const longWave = Math.sin(x * 0.38 + z * 0.24 - seconds * 1.65);
  const shortWave = Math.sin(x * 0.17 - z * 0.61 - seconds * 2.8 + longWave * 0.45);
  return (0.085 * longWave + 0.035 * shortWave) * Math.min(2, Math.max(0.7, swell));
}
