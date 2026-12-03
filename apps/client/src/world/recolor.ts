import * as THREE from 'three';
import type { Ramp } from '../theme/palette.ts';

/**
 * Gradient mapping (§3.1 palette): a photo texture's brightness is remapped
 * onto a palette ramp, keeping all of its detail but none of its hue.
 *
 * Brightness is normalized per texture (mean and spread of its perceptual
 * luminance), so a dark bark texture and a bright sand texture both use their
 * ramp's full range: average texels land on `mid`, the darkest on `dark`.
 */

/** x = mean perceptual luminance, y = range mapped onto the ramp (≈ 4 standard deviations). */
export type LuminanceStats = THREE.Vector2;

const SPREAD_SIGMAS = 4;

/** Linear sRGB → luminance → perceptual (gamma 1/2.2), as in RECOLOR_GLSL. */
function perceptualLuminance(r: number, g: number, b: number): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)) ** (1 / 2.2);
}

/** Stats over RGBA pixels (sRGB bytes); texels with alpha < 50% are skipped (cut-out leaves). */
export function luminanceStats(pixels: Uint8ClampedArray | Uint8Array, step = 1): LuminanceStats {
  let n = 0;
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < pixels.length; i += 4 * step) {
    if (pixels[i + 3]! < 128) continue;
    const l = perceptualLuminance(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!);
    sum += l;
    sum2 += l * l;
    n++;
  }
  if (n === 0) return new THREE.Vector2(0.5, 1);
  const mean = sum / n;
  const std = Math.sqrt(Math.max(sum2 / n - mean * mean, 0));
  return new THREE.Vector2(mean, Math.max(std * SPREAD_SIGMAS, 0.05));
}

const statsCache = new WeakMap<object, LuminanceStats>();

/** Stats of a loaded texture's image, sampled at 128 px. Cached per image. */
export function textureStats(texture: THREE.Texture): LuminanceStats {
  const image = texture.image as CanvasImageSource & { width: number; height: number };
  const cached = statsCache.get(image);
  if (cached) return cached;
  const size = 128;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.drawImage(image, 0, 0, size, size);
  const stats = luminanceStats(ctx.getImageData(0, 0, size, size).data);
  statsCache.set(image, stats);
  return stats;
}

/** Ramp as three linear-space colors for shader uniforms. */
export function rampColors(ramp: Ramp): [THREE.Color, THREE.Color, THREE.Color] {
  return [new THREE.Color(ramp.dark), new THREE.Color(ramp.mid), new THREE.Color(ramp.light)];
}

export const RECOLOR_GLSL = /* glsl */ `
vec3 recolor(vec3 albedo, vec3 dark, vec3 mid, vec3 light, vec2 stats) {
  float l = pow(max(dot(albedo, vec3(0.2126, 0.7152, 0.0722)), 1e-5), 0.4545);
  float t = clamp(0.5 + (l - stats.x) / stats.y, 0.0, 1.0);
  return t < 0.5 ? mix(dark, mid, t * 2.0) : mix(mid, light, t * 2.0 - 1.0);
}
`;

/**
 * Gradient-maps a standard material's albedo texture onto `ramp` (for props
 * that need nothing else from their shader). No-op without a map.
 */
export function applyRecolor(material: THREE.MeshStandardMaterial, ramp: Ramp, sourceColor = 0): void {
  if (!material.map) return;
  const [dark, mid, light] = rampColors(ramp);
  const stats = textureStats(material.map);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRampDark = { value: dark };
    shader.uniforms.uRampMid = { value: mid };
    shader.uniforms.uRampLight = { value: light };
    shader.uniforms.uLumaStats = { value: stats };
    shader.uniforms.uSourceColor = { value: sourceColor };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRampDark;
        uniform vec3 uRampMid;
        uniform vec3 uRampLight;
        uniform vec2 uLumaStats;
        uniform float uSourceColor;
        ${RECOLOR_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D(map, vMapUv);
          vec3 mapped = recolor(sampledDiffuseColor.rgb, uRampDark, uRampMid, uRampLight, uLumaStats);
          diffuseColor *= vec4(mix(mapped, sampledDiffuseColor.rgb, uSourceColor), sampledDiffuseColor.a);
        #endif`,
      );
  };
  material.customProgramCacheKey = () => 'nearshore-recolor';
}
