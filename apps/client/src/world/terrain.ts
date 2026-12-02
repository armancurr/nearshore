import * as THREE from 'three';
import { SEA_LEVEL, smoothstep, type Terrain } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/**
 * Low-poly terrain mesh from the sim heightmap. Non-indexed so every triangle
 * gets one flat color from its height and slope band (palette-driven).
 */
export function createTerrainMesh(terrain: Terrain, palette: Palette): THREE.Mesh {
  const { resolution: n } = terrain.params;
  const { heights, cellSize, origin } = terrain;
  const triCount = (n - 1) * (n - 1) * 2;
  const positions = new Float32Array(triCount * 9);
  const colors = new Float32Array(triCount * 9);

  const c = palette.terrain;
  const bands = {
    seabed: new THREE.Color(c.seabed),
    sand: new THREE.Color(c.sand),
    low: new THREE.Color(c.low),
    high: new THREE.Color(c.high),
    rock: new THREE.Color(c.rock),
    peak: new THREE.Color(c.peak),
  };
  const color = new THREE.Color();
  const tmp = new THREE.Color();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const d = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  const vertex = (ix: number, iz: number, out: THREE.Vector3) =>
    out.set(origin + ix * cellSize, heights[iz * n + ix]!, origin + iz * cellSize);

  let p = 0;
  const pushTri = (v0: THREE.Vector3, v1: THREE.Vector3, v2: THREE.Vector3, seed: number) => {
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    const ny = Math.abs(e1.cross(e2).normalize().y);
    const h = (v0.y + v1.y + v2.y) / 3;
    faceColor(h, ny, bands, color, tmp);
    // Small deterministic brightness jitter so flat areas read as facets.
    const jitter = 1 + (hash(seed) - 0.5) * 0.08;
    color.multiplyScalar(jitter);
    for (const v of [v0, v1, v2]) {
      positions[p] = v.x;
      positions[p + 1] = v.y;
      positions[p + 2] = v.z;
      colors[p] = color.r;
      colors[p + 1] = color.g;
      colors[p + 2] = color.b;
      p += 3;
    }
  };

  const v00 = new THREE.Vector3();
  const v10 = new THREE.Vector3();
  const v01 = new THREE.Vector3();
  const v11 = new THREE.Vector3();
  for (let iz = 0; iz < n - 1; iz++) {
    for (let ix = 0; ix < n - 1; ix++) {
      vertex(ix, iz, v00);
      vertex(ix + 1, iz, v10);
      vertex(ix, iz + 1, v01);
      vertex(ix + 1, iz + 1, v11);
      const cell = iz * n + ix;
      // Counter-clockwise seen from above (+y).
      pushTri(a.copy(v00), b.copy(v01), d.copy(v10), cell * 2);
      pushTri(a.copy(v10), b.copy(v01), d.copy(v11), cell * 2 + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

type Bands = Record<'seabed' | 'sand' | 'low' | 'high' | 'rock' | 'peak', THREE.Color>;

function faceColor(h: number, normalY: number, c: Bands, out: THREE.Color, tmp: THREE.Color): void {
  if (h < SEA_LEVEL - 0.6) {
    out.copy(c.seabed).lerp(c.sand, smoothstep(-6, -0.6, h));
    return;
  }
  if (h < SEA_LEVEL + 2.2) {
    out.copy(c.sand);
    return;
  }
  out.copy(c.low).lerp(c.high, smoothstep(10, 55, h));
  out.lerp(tmp.copy(c.peak), smoothstep(72, 90, h));
  // Steep faces are bare rock.
  const steep = smoothstep(0.82, 0.7, normalY);
  out.lerp(c.rock, steep);
}

function hash(n: number): number {
  let h = Math.imul(n ^ 0x27d4eb2d, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
