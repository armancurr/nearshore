import * as THREE from 'three';
import type { Terrain, WorldItem } from '@nearshore/sim';
import type { ItemModels } from './props.ts';

/** Items further than this aren't drawn (they're small; fog hides them well before). */
const DRAW_DISTANCE = 90;

/**
 * Renders the items lying in the world. Each item is its own small mesh,
 * tilted to the ground under it; the one under the crosshair glows.
 */
export function createWorldItemsView(terrain: Pick<Terrain, 'normalAt'>, models: ItemModels) {
  const group = new THREE.Group();
  group.name = 'world-items';
  const objects = new Map<number, THREE.Object3D>();
  let highlighted: number | null = null;
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const spin = new THREE.Quaternion();

  return {
    group,
    add(item: WorldItem) {
      const object = models.create(item.item);
      const n = terrain.normalAt(item.x, item.z);
      tilt.setFromUnitVectors(up, normal.set(n.x, n.y, n.z));
      spin.setFromAxisAngle(up, item.rotY);
      object.quaternion.copy(tilt).multiply(spin);
      // Sink a hair so the base doesn't float over the bilinear ground.
      object.position.set(item.x, item.y - 0.01, item.z);
      object.userData.uid = item.uid;
      objects.set(item.uid, object);
      group.add(object);
    },
    remove(uid: number) {
      const object = objects.get(uid);
      if (!object) return;
      if (highlighted === uid) highlighted = null;
      group.remove(object);
      objects.delete(uid);
    },
    setHighlighted(uid: number | null) {
      if (uid === highlighted) return;
      const prev = highlighted === null ? undefined : objects.get(highlighted);
      if (prev) models.setHighlighted(prev, false);
      const next = uid === null ? undefined : objects.get(uid);
      if (next) models.setHighlighted(next, true);
      highlighted = uid;
    },
    update(camera: THREE.Vector3) {
      const r2 = DRAW_DISTANCE * DRAW_DISTANCE;
      for (const object of objects.values()) {
        const dx = object.position.x - camera.x;
        const dz = object.position.z - camera.z;
        object.visible = dx * dx + dz * dz < r2;
      }
    },
  };
}

export type WorldItemsView = ReturnType<typeof createWorldItemsView>;
