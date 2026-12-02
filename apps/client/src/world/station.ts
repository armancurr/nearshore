import * as THREE from 'three';
import { SUMMIT_STATION, type StationLayout } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from './props.ts';
import { ascentAt, createSiteKit, type EscapeSite } from './site-kit.ts';

/**
 * Summit Space Station (§4 #1): a launch platform with a one-seat ascent
 * rocket, a lattice service tower and a control hut holding the console
 * players inspect. Drawn around the shared layout in `@nearshore/sim`.
 */

const LAYOUT = SUMMIT_STATION;

export function buildSummitStation(layout: StationLayout, palette: Palette, props: ItemModels): EscapeSite {
  const kit = createSiteKit(layout, palette, props, 'summit-space-station');
  const { add, box } = kit;

  // Launch platform: a low concrete disc.
  const P = LAYOUT.platform;
  add(new THREE.CylinderGeometry(P.radius, P.radius + 0.15, P.height, 48), 'concrete', P.x, P.height / 2, P.z);
  const deck = P.height;

  // Rocket: hold-down posts, engine bell, body, accent bands, fins, nose.
  const R = LAYOUT.rocket;
  const base = deck + R.lift;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    box(0.35, R.lift + 0.3, 0.35, P.x + Math.cos(a) * 1.25, deck + (R.lift + 0.3) / 2, P.z + Math.sin(a) * 1.25, 'steel');
  }
  kit.onVehicle(() => {
    add(new THREE.CylinderGeometry(0.45, 1.05, 1.5, 24, 1, true), 'engine', P.x, base - 0.7, P.z);
    add(new THREE.CylinderGeometry(R.radius, R.radius, R.bodyHeight, 32), 'hull', P.x, base + R.bodyHeight / 2, P.z);
    for (const h of [0.6, R.bodyHeight * 0.55, R.bodyHeight - 0.4]) {
      add(new THREE.CylinderGeometry(R.radius + 0.03, R.radius + 0.03, 0.5, 32), 'hullAccent', P.x, base + h, P.z);
    }
    // Fins over the hold-down posts, leaving the +z, -x and -z sides clear for the access panels.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      add(
        new THREE.BoxGeometry(0.12, 2.6, 1.5),
        'hullAccent',
        P.x + Math.cos(a) * (R.radius + 0.6),
        base + 1.3,
        P.z + Math.sin(a) * (R.radius + 0.6),
        0,
        Math.PI / 2 - a, // the fin's long side (+z) points radially out
        0,
      );
    }
    add(new THREE.ConeGeometry(R.radius, R.noseHeight, 32), 'hull', P.x, base + R.bodyHeight + R.noseHeight / 2, P.z);
    // Crew hatch, facing the tower.
    add(new THREE.BoxGeometry(0.1, 1.1, 0.8), 'steel', P.x + R.radius + 0.02, base + R.bodyHeight - 2.6, P.z);
    // Access points low on the body: fuel port (+z, toward the trail), pressure valve (-x), engine bay (-z).
    add(new THREE.BoxGeometry(0.4, 0.4, 0.12), 'hullAccent', P.x, base + 1.0, P.z + R.radius);
    add(new THREE.CylinderGeometry(0.12, 0.12, 0.25, 12), 'steel', P.x - R.radius - 0.05, base + 0.7, P.z, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16), 'hullAccent', P.x - R.radius - 0.18, base + 0.7, P.z, 0, 0, Math.PI / 2);
    add(new THREE.BoxGeometry(0.9, 0.7, 0.1), 'steel', P.x, base + 0.55, P.z - R.radius);
  });

  // Service tower: four legs, X-braced sections, a platform each section, the umbilical arm.
  const T = LAYOUT.tower;
  const half = T.width / 2;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    box(0.22, T.height, 0.22, T.x + sx * half, deck + T.height / 2, T.z + sz * half, 'steel');
  }
  const sections = Math.floor(T.height / T.section);
  const diag = Math.hypot(T.width, T.section);
  const angle = Math.atan2(T.section, T.width);
  for (let s = 0; s < sections; s++) {
    const y = deck + s * T.section + T.section / 2;
    for (const face of [0, 1, 2, 3]) {
      const ry = (face * Math.PI) / 2;
      const fx = T.x + Math.sin(ry) * half;
      const fz = T.z + Math.cos(ry) * half;
      for (const dir of [1, -1]) {
        // Lies in the face plane: Ry(ry) turns +x onto the face's tangent.
        add(new THREE.BoxGeometry(diag, 0.08, 0.08), 'steel', fx, y, fz, 0, ry, dir * angle);
      }
    }
    if (s > 0) box(T.width + 0.3, 0.1, T.width + 0.3, T.x, deck + s * T.section, T.z, 'steel');
  }
  const armY = base + R.bodyHeight - 2.6;
  const armLength = T.x - half - (P.x + R.radius);
  box(armLength, 0.5, 0.9, P.x + R.radius + armLength / 2, armY, P.z, 'steel');
  // Lift gate at the tower foot, facing the trail: the way up to the crew hatch.
  const gateZ = T.z + half + 0.12;
  for (const sx of [-1, 1]) box(0.12, 2.4, 0.12, T.x + sx * 0.7, deck + 1.2, gateZ, 'hullAccent');
  box(1.52, 0.12, 0.12, T.x, deck + 2.4, gateZ, 'hullAccent');
  for (let i = 0; i < 7; i++) box(0.04, 2.2, 0.04, T.x - 0.6 + i * 0.2, deck + 1.15, gateZ, 'steel');
  box(1.3, 0.05, 0.05, T.x, deck + 1.15, gateZ, 'steel');
  // Cable tray on the tower's outer face.
  box(0.25, 0.9, 1.4, T.x + half + 0.25, deck + 1.15, T.z, 'console');
  // Umbilical winch at the back of the tower.
  box(1.1, 0.7, 0.55, T.x, deck + 0.35, T.z - half - 0.35, 'steel');
  add(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 16), 'hullAccent', T.x, deck + 0.95, T.z - half - 0.35, 0, 0, Math.PI / 2);

  // Control hut with its console and power rack.
  const H = LAYOUT.hut;
  kit.hut(H);

  // Dressing: barrels by the tower, a generator by the hut, crates by the platform.
  kit.decor('Barrel_01', T.x + 2.2, T.z + 2.4, 0.3);
  kit.decor('Barrel_01', T.x + 2.4, T.z + 3.1, 1.2);
  kit.decor('Barrel_01', T.x + 2.9, T.z + 2.0, 2.1);
  kit.decor('portable_generator', H.x + H.width / 2 + 0.9, H.z - 0.8, Math.PI / 2);
  kit.decor('wooden_crate_02', P.x - P.radius - 1.4, P.z + 1.5, 0.2);
  kit.decor('old_military_crate', P.x - P.radius - 1.6, P.z - 1.2, 1.4);

  const vehicle = kit.vehicle;
  return kit.finish({
    nozzle: new THREE.Vector3(P.x, base - 1.45, P.z),
    launch: {
      camera: new THREE.Vector3(7, 1.7, 9.5),
      focus: new THREE.Vector3(P.x, base + 7, P.z),
      minLookY: 2,
      ignitionLead: 3,
      flame: 1,
      smoke: 'exhaust',
      shake: 0.06,
      cinematicLead: 0,
    },
    animate(toLiftoff) {
      vehicle.position.y = toLiftoff === null ? 0 : ascentAt(4.5, toLiftoff);
    },
  });
}
