import * as THREE from 'three';
import { createRng, type Rng } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { NatureModels } from './vegetation.ts';

/**
 * Procedural grass tufts: a handful of thin, tapered, curved blades per tuft,
 * colored root → tip from the palette. Instanced by the vegetation system like
 * any other model (content layer category "grass"), so wind, fade and
 * streaming come from the shared vegetation treatment.
 */

interface TuftSpec {
  blades: number;
  /** Blade height range, in meters. */
  height: [number, number];
  /** Tuft radius, in meters. */
  spread: number;
  dry: boolean;
}

const TUFTS: Record<string, TuftSpec> = {
  GrassTuft_Short: { blades: 11, height: [0.25, 0.45], spread: 0.35, dry: false },
  GrassTuft_Tall: { blades: 10, height: [0.5, 0.9], spread: 0.32, dry: false },
  GrassTuft_Dry: { blades: 9, height: [0.3, 0.65], spread: 0.35, dry: true },
};

/** Segments per blade; the blade is a tapered strip that curves as it rises. */
const SEGMENTS = 3;

export function createGrassModels(palette: Palette): NatureModels {
  // Front-side only: back faces are explicit triangles that keep the upward
  // normals (DoubleSide would flip them and render the far side black).
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
    metalness: 0,
  });
  material.name = 'grass_blades';

  const models: NatureModels = new Map();
  let seed = 1;
  for (const [name, spec] of Object.entries(TUFTS)) {
    const geometry = buildTuft(spec, palette, createRng(seed++));
    models.set(name, [{ geometry, material, keepVertexColors: true }]);
  }
  return models;
}

function buildTuft(spec: TuftSpec, palette: Palette, rng: Rng): THREE.BufferGeometry {
  const g = palette.grass;
  const root = new THREE.Color(spec.dry ? g.dryRoot : g.root);
  const tip = new THREE.Color(spec.dry ? g.dryTip : g.tip);
  const mid = spec.dry ? root.clone().lerp(tip, 0.5) : new THREE.Color(g.mid);
  const dryTip = new THREE.Color(g.dryTip);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();

  for (let b = 0; b < spec.blades; b++) {
    // Blades cluster toward the middle of the tuft.
    const r = Math.sqrt(rng.next()) * spec.spread;
    const a = rng.next() * Math.PI * 2;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r;
    const height = spec.height[0] + rng.next() * (spec.height[1] - spec.height[0]);
    const width = 0.03 + rng.next() * 0.025;
    const facing = rng.next() * Math.PI * 2;
    // Lean outward from the tuft center, plus a random droop.
    const lean = 0.15 + rng.next() * 0.45;
    const leanX = Math.cos(a) * lean + (rng.next() - 0.5) * 0.3;
    const leanZ = Math.sin(a) * lean + (rng.next() - 0.5) * 0.3;
    // Per-blade shade: some blades darker, a few tips dried out.
    const shade = 0.82 + rng.next() * 0.3;
    const tipDryness = spec.dry ? 0 : rng.next() < 0.2 ? 0.5 * rng.next() : 0;

    const across = new THREE.Vector3(Math.cos(facing), 0, Math.sin(facing));
    const base = positions.length / 3;
    for (let s = 0; s <= SEGMENTS; s++) {
      const t = s / SEGMENTS;
      // Curve: horizontal offset grows with the square of height.
      const x = bx + leanX * height * t * t;
      const z = bz + leanZ * height * t * t;
      const y = height * t * (1 - 0.15 * lean * t);
      const w = width * (1 - t * 0.85);
      positions.push(x - across.x * w, y, z - across.z * w, x + across.x * w, y, z + across.z * w);
      // Normals mostly up so blades light like a soft canopy from any side.
      const nx = -across.z * 0.35 + leanX * 0.2;
      const nz = across.x * 0.35 + leanZ * 0.2;
      const len = Math.hypot(nx, 1, nz);
      normals.push(nx / len, 1 / len, nz / len, nx / len, 1 / len, nz / len);

      if (t < 0.5) c.copy(root).lerp(mid, t * 2);
      else c.copy(mid).lerp(tip, (t - 0.5) * 2);
      if (tipDryness > 0) c.lerp(dryTip, tipDryness * t * t);
      c.multiplyScalar(shade);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);

      if (s < SEGMENTS) {
        const i = base + s * 2;
        index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
        index.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}
