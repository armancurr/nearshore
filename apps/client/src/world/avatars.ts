import * as THREE from 'three';
import { PLAYER_MOVEMENT as P } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { RemotePlayer } from '../net/net-game.ts';

/**
 * Other players, grey-box: a capsule in the seat's color with a dark visor
 * showing where they look. Swimmers sink to the shoulders; dropped players
 * (waiting to reconnect) slump.
 */
export function createAvatars(palette: Palette) {
  const group = new THREE.Group();
  group.name = 'avatars';
  const body = new THREE.CapsuleGeometry(P.radius, P.height - P.radius * 2, 6, 16);
  body.translate(0, P.height / 2, 0);
  const visor = new THREE.BoxGeometry(0.42, 0.14, 0.2);
  const visorMaterial = new THREE.MeshStandardMaterial({ color: palette.avatars.visor, roughness: 0.25, metalness: 0.3 });
  const avatars = new Map<number, { root: THREE.Group; head: THREE.Object3D }>();

  const create = (seat: number) => {
    const color = palette.avatars.bodies[seat % palette.avatars.bodies.length]!;
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(body, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
    mesh.castShadow = true;
    const head = new THREE.Group();
    head.position.y = P.eyeHeight;
    const v = new THREE.Mesh(visor, visorMaterial);
    v.position.set(0, 0, -P.radius + 0.06);
    head.add(v);
    root.add(mesh, head);
    group.add(root);
    const avatar = { root, head };
    avatars.set(seat, avatar);
    return avatar;
  };

  return {
    group,
    update(players: Iterable<RemotePlayer>) {
      const seen = new Set<number>();
      for (const p of players) {
        seen.add(p.seat);
        const a = avatars.get(p.seat) ?? create(p.seat);
        a.root.position.set(p.x, p.y, p.z);
        a.root.rotation.set(p.online ? 0 : 0.5, p.yaw, 0, 'YXZ');
        a.head.rotation.x = p.pitch;
        a.root.name = p.name;
      }
      for (const [seat, a] of avatars) {
        if (seen.has(seat)) continue;
        group.remove(a.root);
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

/**
 * The player on a vehicle, grey-box like the other players: capsule limbs
 * between the joints of a fixed pose, in the player's color.
 */
export function createRider(palette: Palette, pose: RiderPose): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rider';
  const skin = new THREE.MeshStandardMaterial({ color: palette.avatars.bodies[0]!, roughness: 0.7 });
  const visorMaterial = new THREE.MeshStandardMaterial({ color: palette.avatars.visor, roughness: 0.25, metalness: 0.3 });
  const up = new THREE.Vector3(0, 1, 0);
  const limb = (a: V3, b: V3, radius: number) => {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const length = from.distanceTo(to);
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.01, length), 4, 10), skin);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(up, to.sub(from).normalize());
    mesh.castShadow = true;
    root.add(mesh);
  };
  // The right side mirrors the left across the rider's middle.
  const mid = pose.hip[0];
  const mirror = (p: V3): V3 => [2 * mid - p[0], p[1], p[2]];
  const chest: V3 = [mid, pose.shoulder[1] - 0.05, pose.shoulder[2]];
  limb(pose.hip, chest, 0.17);
  for (const side of [(p: V3) => p, mirror]) {
    limb(side(pose.shoulder), side(pose.elbow), 0.06);
    limb(side(pose.elbow), side(pose.hand), 0.055);
    const hip: V3 = [mid + (side(pose.knee)[0] - mid) * 0.6, pose.hip[1], pose.hip[2]];
    limb(hip, side(pose.knee), 0.085);
    limb(side(pose.knee), side(pose.foot), 0.07);
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin);
  head.position.set(...pose.head);
  head.castShadow = true;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.1), visorMaterial);
  visor.position.set(pose.head[0], pose.head[1] + 0.01, pose.head[2] - 0.1);
  root.add(head, visor);
  return root;
}
