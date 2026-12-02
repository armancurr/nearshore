import * as THREE from 'three';
import type { Palette } from '../theme/palette.ts';
import { GROUND_ATLAS_GLSL, groundAtlasUniforms, type GroundAtlas } from './ground-atlas.ts';
import type { WaterLighting } from './water.ts';

/**
 * GPU grass (§3.1 realism): individual blades planted around the camera.
 *
 * Every blade is an instance of one curved, tapered strip. Its place comes
 * from a world-space lattice snapped to the camera (so blades never swim as
 * you walk), jittered by a hash of its lattice cell; the ground atlas gives
 * the height and how dense the grass is there. Nothing is stored per blade:
 * the vertex shader builds each one from its cell hash (height, facing,
 * lean, color), bends it in the wind and gives it a rounded normal.
 *
 * Two rings: fine blades close by, sparser and wider ones out to the fade.
 */

interface Ring {
  /** Lattice spacing, in meters (one blade per cell at full density). */
  spacing: number;
  /** Blades along each side of the lattice square. */
  grid: number;
  /** Segments per blade. */
  segments: number;
  /** Blades closer than this belong to the inner ring. */
  inner: number;
  /** Blades farther than this belong to the outer ring (or nothing). */
  outer: number;
  /** Width multiplier (sparser rings use wider blades). */
  widen: number;
}

const RINGS: readonly Ring[] = [
  { spacing: 0.06, grid: 680, segments: 4, inner: 0, outer: 19, widen: 1 },
  { spacing: 0.17, grid: 700, segments: 2, inner: 19, outer: 58, widen: 2.4 },
];

/** Blend band between rings and at the far edge, in meters. */
const HANDOFF = 5;

export function createGrassField(ground: GroundAtlas, palette: Palette, spacingScale: number, detail: boolean) {
  const g = palette.grass;
  const time = { value: 0 };
  const wind = { value: 1 };
  const sunDirection = { value: new THREE.Vector3(0, 1, 0) };
  const sunColor = { value: new THREE.Color(0, 0, 0) };
  const atlas = groundAtlasUniforms(ground);
  const group = new THREE.Group();
  group.name = 'grass-field';

  const shared = {
    uTime: time,
    uGrassWind: wind,
    uRoot: { value: new THREE.Color(g.root) },
    uMid: { value: new THREE.Color(g.mid) },
    uTip: { value: new THREE.Color(g.tip) },
    uDryRoot: { value: new THREE.Color(g.dryRoot) },
    uDryTip: { value: new THREE.Color(g.dryTip) },
    ...atlas.uniforms,
  };

  for (const ring of RINGS) {
    const spacing = ring.spacing * spacingScale;
    const grid = Math.ceil(ring.grid / spacingScale / 2) * 2;
    const segments = detail && ring.inner === 0 ? ring.segments + 1 : ring.segments;
    // Lambert: blades are matte; a specular sky sheen turns a meadow steel-grey.
    const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, {
        uSpacing: { value: spacing },
        uGrid: { value: grid },
        uRing: { value: new THREE.Vector4(ring.inner, ring.outer, HANDOFF, ring.widen * spacingScale) },
      });
      Object.assign(shader.defines ?? (shader.defines = {}), atlas.defines);
      if (detail) {
        shader.defines.GRASS_DETAIL = 1;
        Object.assign(shader.uniforms, { uGrassSunDirection: sunDirection, uGrassSunColor: sunColor });
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
        .replace('#include <beginnormal_vertex>', VERTEX_BLADE)
        .replace('#include <begin_vertex>', 'vec3 transformed = bladePos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vGrassColor;
          #ifdef GRASS_DETAIL
            varying vec3 vGrassTransmission;
          #endif`)
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrassColor;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          #ifdef GRASS_DETAIL
            totalEmissiveRadiance += vGrassTransmission;
          #endif`)
        // Both faces lit with the blade's own (rounded) normal.
        .replace(
          '#include <normal_fragment_begin>',
          THREE.ShaderChunk.normal_fragment_begin.replace(/normal\s*\*=\s*faceDirection;/g, ''),
        );
    };
    material.customProgramCacheKey = () => `nearshore-grass-${detail}`;

    const mesh = new THREE.Mesh(createBladeGeometry(segments, grid * grid), material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = `grass-ring-${ring.spacing}`;
    group.add(mesh);
  }

  return {
    group,
    update(seconds: number, lighting: Pick<WaterLighting, 'lightDir' | 'lightColor'>, storm: number) {
      time.value = seconds;
      wind.value = 1 + storm * 1.3;
      if (detail) {
        sunDirection.value.copy(lighting.lightDir);
        sunColor.value.copy(lighting.lightColor);
      }
    },
  };
}

/** One blade: (side, t) per vertex in `position.xy`; the shader does the rest. */
function createBladeGeometry(segments: number, count: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (let s = 0; s < segments; s++) {
    const t = s / segments;
    positions.push(-1, t, 0, 1, t, 0);
  }
  positions.push(0, 1, 0);
  for (let s = 0; s < segments - 1; s++) {
    const a = s * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const last = (segments - 1) * 2;
  index.push(last, last + 1, segments * 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return geometry;
}

const VERTEX_PARS = /* glsl */ `
  ${GROUND_ATLAS_GLSL}
  uniform float uTime;
  uniform float uGrassWind;
  uniform float uSpacing;
  uniform int uGrid;
  uniform vec4 uRing;
  uniform vec3 uRoot;
  uniform vec3 uMid;
  uniform vec3 uTip;
  uniform vec3 uDryRoot;
  uniform vec3 uDryTip;
  varying vec3 vGrassColor;
  #ifdef GRASS_DETAIL
    uniform vec3 uGrassSunDirection;
    uniform vec3 uGrassSunColor;
    varying vec3 vGrassTransmission;
  #endif

  uvec3 pcg3(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  vec3 hash3(ivec2 c, uint salt) {
    return vec3(pcg3(uvec3(uint(c.x), uint(c.y), salt))) * (1.0 / 4294967295.0);
  }
  /** Smooth value noise from the lattice hash, for patches of tall, short and dry grass. */
  float patchNoise(vec2 p, uint salt) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    ivec2 c = ivec2(i);
    float a = hash3(c, salt).x;
    float b = hash3(c + ivec2(1, 0), salt).x;
    float d = hash3(c + ivec2(0, 1), salt).x;
    float e = hash3(c + ivec2(1, 1), salt).x;
    return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
  }

  void grassBlade(vec2 blade, out vec3 bladePos, out vec3 objectNormal) {
    bladePos = vec3(0.0);
    objectNormal = vec3(0.0, 1.0, 0.0);
    vGrassColor = vec3(0.0);
    #ifdef GRASS_DETAIL
      vGrassTransmission = vec3(0.0);
    #endif
    int gid = gl_InstanceID;
    ivec2 lattice = ivec2(gid % uGrid, gid / uGrid) - uGrid / 2;
    ivec2 cell = ivec2(floor(cameraPosition.xz / uSpacing)) + lattice;
    vec3 h1 = hash3(cell, 7u);
    vec3 h2 = hash3(cell, 13u);
    vec2 rootXZ = (vec2(cell) + h1.xy) * uSpacing;
    float dist = distance(rootXZ, cameraPosition.xz);
    // Reject the square's corners and empty ground before evaluating patch noise,
    // then skip wind, height lookup and lighting for every discarded blade.
    float edgeDistance = dist + (h2.z - 0.5) * uRing.z;
    if (edgeDistance > uRing.y - 0.5 * uRing.z ||
        (uRing.x > 0.0 && edgeDistance < uRing.x - 0.5 * uRing.z)) return;
    vec2 ground = groundSample(rootXZ);
    if (ground.y <= 0.0) return;
    float lush = patchNoise(rootXZ / 7.0, 3u);
    float tuft = smoothstep(0.29, 0.75, patchNoise(rootXZ / 1.7, 31u));
    float density = clamp(sqrt(ground.y) * mix(0.22, 1.55, tuft) * mix(0.62, 1.15, lush), 0.0, 0.96);
    if (h1.z > density) return;
    float dry = smoothstep(0.55, 0.85, patchNoise(rootXZ / 23.0, 5u));

    float height = mix(0.17, 0.7, h2.x * h2.x) * mix(0.66, 1.15, lush) * mix(0.82, 1.12, tuft);
    float width = mix(0.008, 0.015, h2.y) * uRing.w;
    float facing = h2.y * 6.2831853;
    vec3 across = vec3(cos(facing), 0.0, sin(facing));
    vec3 forward = vec3(-across.z, 0.0, across.x);

    // Wind: a slow rolling wave plus a quicker flutter, mostly along one direction.
    vec2 windDir = normalize(vec2(0.8, 0.6));
    float wave = sin(dot(rootXZ, windDir) * 0.32 - uTime * 1.6) * 0.5 + 0.5;
    float flutter = sin(uTime * 4.3 + h1.x * 31.0) * 0.5 + 0.5;
    float windAmount = (wave * 0.45 + flutter * 0.12) * uGrassWind;
    vec3 leanDir = normalize(forward * (0.35 + h1.y * 0.5) + vec3(windDir.x, 0.0, windDir.y) * windAmount * 1.4 + vec3(1e-4));
    float lean = clamp(0.12 + h2.z * 0.3 + windAmount * 0.45, 0.0, 0.9);

    // Quadratic Bézier from the root, up, then over toward the lean.
    float t = blade.y;
    // On the drawn triangles, a little under: the half-float heights are good to a few cm.
    vec3 base = vec3(rootXZ.x, groundMeshHeight(rootXZ) - 0.06, rootXZ.y);
    vec3 p1 = base + vec3(0.0, height, 0.0);
    vec3 p2 = base + vec3(0.0, height * (1.0 - lean * 0.45), 0.0) + leanDir * height * lean;
    float u = 1.0 - t;
    bladePos = u * u * base + 2.0 * u * t * p1 + t * t * p2;
    vec3 tangent = normalize(2.0 * u * (p1 - base) + 2.0 * t * (p2 - p1) + vec3(0.0, 1e-4, 0.0));
    #ifdef GRASS_DETAIL
      float twist = (h1.x - 0.5) * t * 1.4;
      across = across * cos(twist) + forward * sin(twist);
      float taper = mix(0.72, 1.0, smoothstep(0.0, 0.24, t)) * pow(1.0 - t, 0.7);
      bladePos += across * blade.x * width * taper;
    #else
      bladePos += across * blade.x * width * (1.0 - t * 0.9);
    #endif

    // Rounded across its width, and bent toward the sky so a meadow lights softly.
    vec3 faceN = normalize(cross(across, tangent));
    objectNormal = normalize(faceN + across * blade.x * 0.45 + vec3(0.0, 0.9, 0.0));

    vec3 root = mix(uRoot, uDryRoot, dry);
    vec3 tip = mix(mix(uTip, uMid, h1.x * 0.5), uDryTip, dry * (0.6 + 0.4 * h2.x));
    vec3 color = t < 0.5 ? mix(root, mix(root, tip, 0.5), t * 2.0) : mix(mix(root, tip, 0.5), tip, t * 2.0 - 1.0);
    // Darker at the roots (self-shadowing in the sward), a touch of per-blade shade.
    vGrassColor = color * mix(0.62, 1.15, smoothstep(0.0, 0.8, t)) * (0.85 + 0.3 * h1.x);
    #ifdef GRASS_DETAIL
      // Thin leaf tips pick up light from behind, especially at low sun angles.
      vec3 eye = normalize(cameraPosition - bladePos);
      float backlight = max(dot(-eye, uGrassSunDirection), 0.0);
      float thickness = smoothstep(0.28, 0.95, t);
      float facingLight = abs(dot(faceN, uGrassSunDirection));
      vGrassTransmission = tip * uGrassSunColor * backlight * backlight * thickness * facingLight * 0.19;
    #endif
  }
`;

const VERTEX_BLADE = /* glsl */ `
  vec3 bladePos;
  vec3 objectNormal;
  grassBlade(position.xy, bladePos, objectNormal);
`;

export type GrassField = ReturnType<typeof createGrassField>;
