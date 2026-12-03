import * as THREE from 'three';
import type { Palette } from '../theme/palette.ts';
import type { RemotePlayer } from '../net/net-game.ts';
import { Character, type CharacterModel } from './characters.ts';

/**
 * Other players: each seat's character (world/characters.ts), walking,
 * jogging or sprinting at the speed they're moving. Swimmers sink to the
 * shoulders; dropped players (waiting to reconnect) slump.
 */
export function createAvatars(models: readonly CharacterModel[]) {
  const group = new THREE.Group();
  group.name = 'avatars';
  const avatars = new Map<number, { character: Character; x: number; y: number; z: number; speed: number; climb: number }>();

  const create = (seat: number, p: RemotePlayer) => {
    const character = new Character(models[seat % models.length]!);
    group.add(character.root);
    const avatar = { character, x: p.x, y: p.y, z: p.z, speed: 0, climb: 0 };
    avatars.set(seat, avatar);
    return avatar;
  };

  return {
    group,
    update(players: Iterable<RemotePlayer>, dt: number) {
      const seen = new Set<number>();
      for (const p of players) {
        seen.add(p.seat);
        const a = avatars.get(p.seat) ?? create(p.seat, p);
        // Speed from the interpolated positions, smoothed (snapshots arrive in steps).
        const k = 1 - Math.exp(-10 * dt);
        const moved = dt > 0 ? Math.hypot(p.x - a.x, p.z - a.z) / dt : 0;
        a.speed += (Math.min(moved, 20) - a.speed) * k;
        a.climb += ((dt > 0 ? (p.y - a.y) / dt : 0) - a.climb) * k;
        a.x = p.x;
        a.y = p.y;
        a.z = p.z;
        const { root } = a.character;
        root.position.set(p.x, p.y, p.z);
        root.rotation.set(p.online ? 0 : 0.5, p.yaw, 0, 'YXZ');
        root.name = p.name;
        a.character.update(dt, {
          speed: a.speed,
          grounded: Math.abs(a.climb) < 3,
          swimming: p.mode === 'swim',
          pose: 'stand',
        });
      }
      for (const [seat, a] of avatars) {
        if (seen.has(seat)) continue;
        group.remove(a.character.root);
        avatars.delete(seat);
      }
    },
    get count() {
      return avatars.size;
    },
  };
}

type V3 = readonly [number, number, number];

/** A seated (or standing) rider's joints in the vehicle's frame: x right, y up, z toward the back. One side's joints; the other mirrors them across the hip. */
export interface RiderPose {
  readonly hip: V3;
  readonly shoulder: V3;
  readonly head: V3;
  readonly hand: V3;
  readonly elbow: V3;
  readonly knee: V3;
  readonly foot: V3;
}

/** Original, stylized coastal rider in lightweight work clothes. */
export function createRider(palette: Palette, pose: RiderPose): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rider';
  const weaveSize = 32;
  const pixels = new Uint8Array(weaveSize * weaveSize * 4);
  for (let y = 0; y < weaveSize; y++) {
    for (let x = 0; x < weaveSize; x++) {
      const value = 224 + Math.round(16 * Math.cos(x * Math.PI / 2) * Math.cos(y * Math.PI / 2));
      pixels.set([value, value, value, 255], (y * weaveSize + x) * 4);
    }
  }
  const weave = new THREE.DataTexture(pixels, weaveSize, weaveSize);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.repeat.set(9, 6);
  weave.magFilter = THREE.LinearFilter;
  weave.minFilter = THREE.LinearMipmapLinearFilter;
  weave.generateMipmaps = true;
  weave.needsUpdate = true;
  const cloth = (color: string, woven = false) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.87, map: woven ? weave : null });
  const skin = cloth(palette.rider.skin);
  const hair = cloth(palette.rider.hair);
  const shirt = cloth(palette.rider.shirt, true);
  const shorts = cloth(palette.rider.shorts, true);
  const scarf = cloth(palette.rider.scarf, true);
  const sandals = cloth(palette.rider.sandals);
  const up = new THREE.Vector3(0, 1, 0);
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, position: V3) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  const ellipse = (position: V3, scale: V3, material: THREE.Material) => {
    add(sphere, material, position).scale.set(...scale);
  };
  const limb = (a: V3, b: V3, width: number, material: THREE.Material, depth = 1) => {
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const length = axis.length();
    const mesh = add(
      new THREE.CapsuleGeometry(width, Math.max(0.01, length - width), 5, 12),
      material,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    );
    mesh.quaternion.setFromUnitVectors(up, axis.normalize());
    mesh.scale.z = depth;
  };

  const mid = pose.hip[0];
  const chest: V3 = [mid, pose.shoulder[1] - 0.04, pose.shoulder[2]];
  const neck: V3 = [mid, pose.head[1] - 0.14, pose.head[2] + 0.015];
  limb(pose.hip, chest, 0.193, shirt, 0.63);
  ellipse(pose.hip, [0.177, 0.105, 0.115], shorts);
  limb(chest, neck, 0.067, scarf);
  for (const sign of [1, -1]) {
    const side = (p: V3): V3 => [mid + (p[0] - mid) * sign, p[1], p[2]];
    const upper = side(pose.shoulder);
    const elbow = side(pose.elbow);
    const sleeve: V3 = [(upper[0] + elbow[0]) / 2, (upper[1] + elbow[1]) / 2, (upper[2] + elbow[2]) / 2];
    limb(upper, sleeve, 0.072, shirt);
    limb(sleeve, elbow, 0.057, skin);
    limb(elbow, side(pose.hand), 0.048, skin);
    ellipse(side(pose.hand), [0.049, 0.042, 0.055], skin);
    const hip: V3 = [mid + (pose.knee[0] - mid) * sign * 0.65, pose.hip[1], pose.hip[2]];
    limb(hip, side(pose.knee), 0.082, shorts);
    limb(side(pose.knee), side(pose.foot), 0.061, skin);
    const foot = side(pose.foot);
    ellipse([foot[0], foot[1] - 0.024, foot[2] - 0.035], [0.071, 0.043, 0.134], sandals);
  }
  const [x, y, z] = pose.head;
  ellipse(pose.head, [0.119, 0.148, 0.115], skin);
  ellipse([x, y + 0.071, z + 0.024], [0.127, 0.094, 0.113], hair);
  ellipse([x, y - 0.01, z - 0.108], [0.023, 0.03, 0.032], skin);
  for (const sign of [1, -1]) {
    ellipse([x + sign * 0.116, y - 0.005, z + 0.014], [0.018, 0.035, 0.026], skin);
    ellipse([x + sign * 0.041, y + 0.021, z - 0.102], [0.013, 0.006, 0.01], hair);
  }
  return root;
}
