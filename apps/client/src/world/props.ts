import * as THREE from 'three';
import { assetUrl } from '../render/asset-url.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { ItemDef } from '@nearshore/content';
import type { Palette, Ramp } from '../theme/palette.ts';
import { tameGltfMaterials } from './gltf-materials.ts';
import { applyRecolor } from './recolor.ts';

/**
 * Item props (§5.4): Poly Haven scans from `props.glb`
 * (tools/assets/build-props.ts) plus a few procedural props (`proc_*`) where
 * no CC0 model fits. Every prop is at real size, centered on x/z, resting on
 * y = 0. Scanned textures are gradient-mapped onto the item's palette ramp.
 */

export const PROPS_URL = assetUrl('props/props.glb');

export interface ItemModels {
  /** A new instance of the item's model (geometry and materials are shared). */
  create(item: string): THREE.Object3D;
  /** Swaps an instance's materials to the highlighted (aimed-at) variant and back. */
  setHighlighted(object: THREE.Object3D, on: boolean): void;
  /** Bounding box of the item's model, in its own space. */
  bounds(item: string): THREE.Box3;
  /** A scanned prop that isn't an item (site dressing), gradient-mapped onto `ramp`. */
  createDecor(model: string, ramp: Ramp): THREE.Object3D;
}

export async function loadItemModels(items: readonly ItemDef[], palette: Palette, anisotropy: number): Promise<ItemModels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(PROPS_URL);
  tameGltfMaterials(gltf.scene, anisotropy);
  const scanned = new Map(gltf.scene.children.map((node) => [node.name, node]));
  const procedural = createProceduralProps(palette);

  const templates = new Map<string, THREE.Object3D>();
  const boxes = new Map<string, THREE.Box3>();
  const highlightOf = new Map<THREE.Material, THREE.Material>();
  const baseOf = new Map<THREE.Material, THREE.Material>();
  const highlight = new THREE.Color(palette.items.highlight);

  const variants = (source: THREE.MeshStandardMaterial, item: string) => {
    const ramp = palette.items.ramps[item] ?? palette.items.fallback;
    const base = source.clone();
    applyRecolor(base, ramp);
    const lit = source.clone();
    applyRecolor(lit, ramp);
    lit.emissive.copy(highlight);
    lit.emissiveIntensity = 0.28;
    highlightOf.set(base, lit);
    baseOf.set(lit, base);
    return base;
  };

  for (const def of items) {
    const source = scanned.get(def.model) ?? procedural.get(def.model);
    if (!source) throw new Error(`item "${def.id}": model "${def.model}" is not in props.glb or the procedural props`);
    // Wrapped, so the node's own transform (meshopt dequantization) stays intact.
    const template = new THREE.Group();
    template.add(source.clone(true));
    template.name = def.id;
    template.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (scanned.has(def.model)) obj.material = variants(obj.material as THREE.MeshStandardMaterial, def.id);
      else if (!highlightOf.has(obj.material as THREE.Material)) {
        const lit = (obj.material as THREE.MeshStandardMaterial).clone();
        lit.emissive.copy(highlight);
        lit.emissiveIntensity = 0.28;
        highlightOf.set(obj.material as THREE.Material, lit);
        baseOf.set(lit, obj.material as THREE.Material);
      }
    });
    template.updateMatrixWorld(true);
    templates.set(def.id, template);
    boxes.set(def.id, new THREE.Box3().setFromObject(template));
  }

  const decorMaterials = new Map<string, THREE.MeshStandardMaterial>();

  return {
    createDecor(model, ramp) {
      const source = scanned.get(model);
      if (!source) throw new Error(`decor model "${model}" is not in props.glb`);
      const object = new THREE.Group();
      object.add(source.clone(true));
      object.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const material = obj.material as THREE.MeshStandardMaterial;
        const key = `${material.uuid}|${ramp.dark}|${ramp.mid}|${ramp.light}`;
        let recolored = decorMaterials.get(key);
        if (!recolored) {
          recolored = material.clone();
          applyRecolor(recolored, ramp);
          decorMaterials.set(key, recolored);
        }
        obj.material = recolored;
      });
      return object;
    },
    create(item) {
      const template = templates.get(item);
      if (!template) throw new Error(`no model for item "${item}"`);
      return template.clone(true);
    },
    setHighlighted(object, on) {
      object.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const material = obj.material as THREE.Material;
        const swap = on ? highlightOf.get(material) : baseOf.get(material);
        if (swap) obj.material = swap;
      });
    },
    bounds(item) {
      return boxes.get(item)?.clone() ?? new THREE.Box3();
    },
  };
}

/** Props with no fitting CC0 model: simple, real-sized shapes in palette colors. */
function createProceduralProps(palette: Palette): Map<string, THREE.Object3D> {
  const c = palette.items;
  const mat = (color: string, roughness: number, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const props = new Map<string, THREE.Object3D>();

  // 12 V battery: 26 × 18 × 17 cm case, a label band, two terminals.
  {
    const group = new THREE.Group();
    const w = 0.26;
    const h = 0.18;
    const d = 0.17;
    const body = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.012), mat(c.batteryCase, 0.75));
    body.position.y = h / 2;
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.002, 0.05, d + 0.002), mat(c.batteryLabel, 0.6));
    band.position.y = h * 0.55;
    const terminal = new THREE.CylinderGeometry(0.011, 0.013, 0.022, 12);
    const plus = new THREE.Mesh(terminal, mat(c.terminalPositive, 0.4, 0.6));
    plus.position.set(-w * 0.34, h + 0.011, -d * 0.25);
    const minus = new THREE.Mesh(terminal, mat(c.terminalNegative, 0.4, 0.6));
    minus.position.set(w * 0.34, h + 0.011, -d * 0.25);
    group.add(body, band, plus, minus);
    props.set('proc_battery', group);
  }

  // Wire spool, lying on its side: two flanges, a wound core and a loose end.
  {
    const group = new THREE.Group();
    const spool = mat(c.spool, 0.8);
    const wire = mat(c.wire, 0.45, 0.3);
    const flange = new THREE.CylinderGeometry(0.075, 0.075, 0.008, 28);
    const a = new THREE.Mesh(flange, spool);
    a.position.y = 0.004;
    const b = new THREE.Mesh(flange, spool);
    b.position.y = 0.076;
    const wound = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.064, 28, 6), wire);
    wound.position.y = 0.04;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.058, 0.05, 0),
      new THREE.Vector3(0.1, 0.03, 0.03),
      new THREE.Vector3(0.15, 0.006, 0.02),
      new THREE.Vector3(0.21, 0.004, -0.03),
    ]);
    const end = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.004, 6), wire);
    group.add(a, b, wound, end);
    props.set('proc_wire_spool', group);
  }

  return props;
}

/**
 * Renders a small icon of each item (transparent PNG data URLs) with a
 * throwaway renderer, so the hotbar shows the real models.
 */
export function renderItemIcons(models: ItemModels, items: readonly ItemDef[], palette: Palette, size = 128): Map<string, string> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(palette.items.iconAmbient, palette.items.iconAmbient, 2.2));
  const key = new THREE.DirectionalLight(palette.items.iconLight, 3.4);
  key.position.set(1, 2, 1.5);
  scene.add(key);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
  const icons = new Map<string, string>();
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const sphere = new THREE.Sphere();

  for (const def of items) {
    const object = models.create(def.id);
    scene.add(object);
    object.updateMatrixWorld(true);
    box.setFromObject(object).getCenter(center);
    box.getBoundingSphere(sphere);
    const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.02;
    camera.position.copy(center).add(new THREE.Vector3(0.45, 1.1, 0.75).normalize().multiplyScalar(dist));
    camera.lookAt(center);
    renderer.render(scene, camera);
    icons.set(def.id, canvas.toDataURL('image/png'));
    scene.remove(object);
  }

  renderer.dispose();
  renderer.forceContextLoss();
  return icons;
}
