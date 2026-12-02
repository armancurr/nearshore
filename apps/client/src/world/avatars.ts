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
