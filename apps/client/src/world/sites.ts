import * as THREE from 'three';
import {
  CANOPY_BALLOON,
  RADIO_MAST,
  SILO,
  SUNKEN_POD,
  canopyStairs,
  holdSteps,
  rightRack,
  type StationLayout,
} from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from './props.ts';
import { ascentAt, createSiteKit, type EscapeSite } from './site-kit.ts';

/**
 * The escape sites after the summit station (§4, Phase 6), each drawn around
 * its layout in `@nearshore/sim`: Radio Mast, Cliffside Silo, Sunken Pod and
 * Canopy Balloon. Each one's `animate` plays its launch: the drone flying in,
 * the blast doors opening, the pod blowing out of the hold, the envelope
 * filling and the balloon rising.
 */

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A glowing lamp that isn't merged (it blinks). */
function blinker(color: string, radius: number) {
  const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0 });
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), material);
}

// ---------------------------------------------------------------------------
// Radio Mast

export function buildRadioMast(layout: StationLayout, palette: Palette, props: ItemModels): EscapeSite {
  const kit = createSiteKit(layout, palette, props, 'radio-mast');
  const { box, cylinder, strut, add } = kit;
  const { mast: M, guys: G, pad: P, hut: H, generator: Gen, beacon: B } = RADIO_MAST;
  const s = palette.station;

  // Mast: a concrete footing and the lattice, painted in aviation bands every two sections.
  box(M.width + 0.6, 0.35, M.width + 0.6, M.x, 0.175, M.z, 'concrete');
  for (let y = 0, i = 0; y < M.height - 1e-3; y += M.section, i++) {
    kit.lattice(M.x, M.z, M.width, M.section, M.section, Math.floor(i / 2) % 2 === 0 ? 'hullAccent' : 'hull', 0.07, 0.35 + y);
  }
  const top = M.height + 0.35;
  box(M.width + 0.5, 0.08, M.width + 0.5, M.x, top, M.z, 'steel');
  strut({ x: M.x, y: top, z: M.z }, { x: M.x, y: top + 4.5, z: M.z }, 0.035, 'steel');
  // Panel antennas on three faces near the top, a dish lower down.
  for (const [dx, dz, ry] of [[1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2], [0, 1, 0]] as const) {
    box(0.12, 1.7, 0.36, M.x + dx * (M.width / 2 + 0.12), top - 2.2, M.z + dz * (M.width / 2 + 0.12), 'hull', ry);
  }
  add(new THREE.CylinderGeometry(0.75, 0.18, 0.32, 24, 1, true), 'hull', M.x, 17, M.z + M.width / 2 + 0.45, Math.PI / 2, 0, 0);
  box(0.3, 0.3, 0.4, M.x, 17, M.z + M.width / 2 + 0.15, 'steel');
  const aviation = blinker(s.aviation, 0.16);
  aviation.position.set(M.x, top + 4.6, M.z);
  kit.group.add(aviation);

  // Guy wires from three heights to each anchor; the first anchor carries the tensioner.
  G.angles.forEach((a, i) => {
    const ax = M.x + Math.cos(a) * G.distance;
    const az = M.z + Math.sin(a) * G.distance;
    box(0.9, 0.5, 0.9, ax, 0.25, az, 'concrete');
    box(0.25, 0.25, 0.25, ax, 0.6, az, 'steel');
    for (const h of G.heights) {
      const attach = { x: M.x + Math.cos(a) * (M.width / 2), y: 0.35 + h, z: M.z + Math.sin(a) * (M.width / 2) };
      strut(attach, { x: ax, y: 0.7, z: az }, 0.014, 'cable', 4);
    }
    if (i === 0) {
      // A turnbuckle on the lowest wire, a meter above the block.
      const d = new THREE.Vector3(M.x - ax, 0.35 + G.heights[0]! - 0.7, M.z - az).normalize();
      strut({ x: ax + d.x * 0.3, y: 0.7 + d.y * 0.3, z: az + d.z * 0.3 }, { x: ax + d.x * 1.1, y: 0.7 + d.y * 1.1, z: az + d.z * 1.1 }, 0.05, 'rust');
    }
  });

  // The junction box on its post at the mast foot, the feed line down the −x face with its arrester.
  box(0.1, 1.3, 0.1, M.x, 0.65, M.z + M.width / 2 + 0.45, 'steel');
  box(0.55, 0.7, 0.3, M.x, 1.0, M.z + M.width / 2 + 0.45, 'console');
  strut({ x: M.x - M.width / 2 - 0.12, y: 21, z: M.z + 0.2 }, { x: M.x - M.width / 2 - 0.12, y: 1.6, z: M.z + 0.2 }, 0.04, 'cable', 6);
  box(0.25, 0.5, 0.3, M.x - M.width / 2 - 0.2, 1.3, M.z, 'steel');
  // The feed line runs on a cable bridge to the hut's right wall.
  const from = new THREE.Vector3(M.x - M.width / 2 - 0.12, 2.3, M.z + 0.2);
  const to = new THREE.Vector3(H.x + H.width / 2 + 0.1, 2.3, H.z - 1.2);
  const run = to.clone().sub(from);
  const runLength = Math.hypot(run.x, run.z);
  const runYaw = Math.atan2(-run.z, run.x);
  box(runLength, 0.06, 0.4, (from.x + to.x) / 2, 2.3, (from.z + to.z) / 2, 'steel', runYaw);
  strut(from, to, 0.04, 'cable', 6);
  for (let i = 1; i < 4; i++) {
    const p = from.clone().lerp(to, i / 4);
    box(0.08, 2.3, 0.08, p.x, 1.15, p.z, 'steel');
  }
  strut({ x: M.x - M.width / 2 - 0.12, y: 1.6, z: M.z + 0.2 }, from, 0.04, 'cable', 6);

  // Equipment hut: the console and power rack, the transmitter cabinet on the right wall, a whip on the roof.
  kit.hut(H);
  const tx = rightRack(H);
  kit.rack(tx.x, tx.z, 0, -1);
  strut({ x: H.x + 1.6, y: H.height + 0.18, z: H.z - 1.2 }, { x: H.x + 1.6, y: H.height + 3.2, z: H.z - 1.2 }, 0.025, 'steel');

  // Generator on its skid, an exhaust stub and a cable to the hut.
  box(1.5, 0.12, 0.9, Gen.x, 0.06, Gen.z, 'steel');
  box(1.3, 0.78, 0.8, Gen.x, 0.51, Gen.z, 'hullPaint');
  for (let i = 0; i < 5; i++) box(0.04, 0.4, 0.02, Gen.x - 0.35 + i * 0.12, 0.55, Gen.z + 0.41, 'steel');
  cylinder(0.05, 0.5, Gen.x + 0.45, 0.9, Gen.z - 0.2, 'engine', 8);
  cylinder(0.09, 0.06, Gen.x - 0.4, 0.9, Gen.z - 0.15, 'steel', 12);
  strut({ x: Gen.x - 0.65, y: 0.4, z: Gen.z }, { x: H.x + H.width / 2 + 0.1, y: 0.4, z: Gen.z }, 0.025, 'cable', 5);

  // Landing pad: concrete disc, a painted ring and an H, edge lights.
  cylinder(P.radius, P.height, P.x, 0, P.z, 'concrete', 48);
  add(new THREE.RingGeometry(P.radius - 0.45, P.radius - 0.25, 48), 'hull', P.x, P.height + 0.006, P.z, -Math.PI / 2);
  box(0.35, 0.01, 2.2, P.x - 0.75, P.height + 0.006, P.z, 'hull');
  box(0.35, 0.01, 2.2, P.x + 0.75, P.height + 0.006, P.z, 'hull');
  box(1.15, 0.01, 0.35, P.x, P.height + 0.006, P.z, 'hull');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    cylinder(0.08, 0.14, P.x + Math.cos(a) * (P.radius - 0.12), P.height, P.z + Math.sin(a) * (P.radius - 0.12), 'console', 8);
  }
  // The beacon post with its strobe.
  box(0.3, 1.3, 0.3, B.x, 0.65, B.z, 'steel');
  box(0.36, 0.3, 0.36, B.x, 1.2, B.z, 'console');
  const strobe = blinker(s.aviation, 0.13);
  strobe.position.set(B.x, 1.48, B.z);
  kit.group.add(strobe);

  kit.decor('Barrel_01', Gen.x + 1.2, Gen.z + 0.4, 0.7);
  kit.decor('Barrel_01', Gen.x + 1.5, Gen.z - 0.3, 2.2);
  kit.decor('old_military_crate', H.x - H.width / 2 - 0.9, H.z + 1.2, 0.4);
  kit.decor('wooden_crate_02', M.x - 2.3, M.z + 2.4, 0.9);

  // The pickup drone: a cargo quadcopter, built around its skids (vehicle space = pad center).
  const rotors: THREE.Mesh[] = [];
  const rotorMaterial = new THREE.MeshStandardMaterial({ color: s.engine, roughness: 0.5, transparent: true, opacity: 0.75 });
  kit.onVehicle(() => {
    box(1.3, 0.55, 2.3, 0, 0.75, 0, 'hullPaint');
    box(1.1, 0.4, 0.6, 0, 0.7, -1.4, 'hull');
    box(1.32, 0.08, 2.32, 0, 1.06, 0, 'hullAccent');
    for (const sx of [-1, 1]) {
      strut({ x: sx * 0.55, y: 0, z: -0.9 }, { x: sx * 0.55, y: 0, z: 0.9 }, 0.04, 'steel', 6);
      for (const sz of [-0.6, 0.6]) strut({ x: sx * 0.55, y: 0, z: sz }, { x: sx * 0.45, y: 0.5, z: sz }, 0.03, 'steel', 6);
    }
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const rx = sx * 1.55;
      const rz = sz * 1.55;
      strut({ x: sx * 0.5, y: 0.9, z: sz * 0.7 }, { x: rx, y: 1.0, z: rz }, 0.06, 'steel', 6);
      add(new THREE.CylinderGeometry(0.78, 0.78, 0.22, 24, 1, true), 'steel', rx, 1.05, rz);
      cylinder(0.1, 0.2, rx, 0.92, rz, 'engine', 10);
    }
  });
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const rotor = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.02, 0.1), rotorMaterial);
    rotor.position.set(sx * 1.55, 1.13, sz * 1.55);
    kit.vehicle.add(rotor);
    rotors.push(rotor);
  }

  const vehicle = kit.vehicle;
  const landing = new THREE.Vector3(P.x, P.height, P.z);
  /** Where the drone comes from (local, relative to the pad): high over the far side. */
  const inbound = new THREE.Vector3(-60, 55, -100);
  const APPROACH = 32;
  const TOUCHDOWN = 4;
  let calling = false;
  vehicle.visible = false;

  return kit.finish({
    nozzle: new THREE.Vector3(0, 0.6, 0),
    launch: {
      camera: new THREE.Vector3(-0.3, 1.7, -0.4),
      focus: new THREE.Vector3(0, 0.8, 0),
      minLookY: 0.5,
      ignitionLead: 0,
      flame: 0,
      smoke: 'none',
      shake: 0,
      cinematicLead: 11,
    },
    animate(toLiftoff, dt) {
      calling = toLiftoff !== null;
      if (toLiftoff === null || toLiftoff > APPROACH) {
        vehicle.visible = false;
        return;
      }
      vehicle.visible = true;
      for (const [i, rotor] of rotors.entries()) rotor.rotation.y += dt * (i % 2 ? -38 : 38);
      if (toLiftoff > TOUCHDOWN) {
        // Fly in: across fast, then settle straight down onto the pad.
        const u = (APPROACH - toLiftoff) / (APPROACH - TOUCHDOWN);
        const across = 1 - (1 - u) ** 3;
        const down = (1 - u) ** 1.6;
        vehicle.position.set(landing.x + inbound.x * (1 - across), landing.y + inbound.y * down + 0.02, landing.z + inbound.z * (1 - across));
        vehicle.rotation.set(-0.25 * (1 - u), Math.atan2(inbound.x, inbound.z), 0);
      } else if (toLiftoff > 0) {
        vehicle.position.copy(landing);
        vehicle.rotation.set(0, Math.atan2(inbound.x, inbound.z), 0);
      } else {
        // Climb out, nose down, heading back the way it came.
        const t = -toLiftoff;
        const climb = ascentAt(3.2, toLiftoff);
        const away = Math.max(0, t - 1.5) ** 2 * 1.2;
        const dir = inbound.clone().setY(0).normalize();
        vehicle.position.set(landing.x + dir.x * away, landing.y + climb, landing.z + dir.z * away);
        vehicle.rotation.set(-Math.min(0.3, Math.max(0, t - 1) * 0.15), Math.atan2(inbound.x, inbound.z), 0);
      }
    },
    update(time) {
      aviation.material.emissiveIntensity = Math.sin(time * 2.2) > 0.6 ? 4 : 0.2;
      strobe.material.emissiveIntensity = calling ? (Math.sin(time * 9) > 0.3 ? 5 : 0.2) : 0;
    },
  });
}

// ---------------------------------------------------------------------------
// Cliffside Silo

export function buildSilo(layout: StationLayout, palette: Palette, props: ItemModels): EscapeSite {
  const kit = createSiteKit(layout, palette, props, 'cliffside-silo');
  const { box, cylinder, strut, add } = kit;
  const { shaft: S, rocket: R, hut: H, generator: Gen, fuelStand: F } = SILO;
  const s = palette.station;

  // The collar: an outer wall, the top ring with a hazard band, the shaft's dark inside.
  add(new THREE.CylinderGeometry(S.rim, S.rim + 0.15, S.rimHeight, 48, 1, true), 'concrete', S.x, S.rimHeight / 2, S.z);
  add(new THREE.RingGeometry(S.radius, S.rim, 48), 'concrete', S.x, S.rimHeight, S.z, -Math.PI / 2);
  add(new THREE.RingGeometry(S.rim - 0.35, S.rim - 0.1, 48), 'hullAccent', S.x, S.rimHeight + 0.004, S.z, -Math.PI / 2);
  add(new THREE.CylinderGeometry(S.radius, S.radius, S.rimHeight + 0.2, 40, 1, true), 'pit', S.x, S.rimHeight / 2 - 0.1, S.z);
  add(new THREE.CircleGeometry(S.radius, 40), 'pit', S.x, 0.03, S.z, -Math.PI / 2);

  // Blast doors: two half-disc leaves over the shaft, hinged at their outer edges (not merged: they swing open).
  const doorMaterial = kit.materialFor('concrete');
  const stripeMaterial = kit.materialFor('hullAccent');
  const leafR = S.radius + 0.4;
  const doors = [-1, 1].map((side) => {
    const hinge = new THREE.Group();
    hinge.position.set(S.x + side * leafR, S.rimHeight + 0.02, S.z);
    // Theta measures from +z toward +x: [0, π] is the +x half.
    const leaf = new THREE.Mesh(new THREE.CylinderGeometry(leafR, leafR, 0.3, 32, 1, false, side > 0 ? 0 : Math.PI, Math.PI), doorMaterial);
    leaf.position.set(-side * leafR, 0.15, 0);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    hinge.add(leaf);
    // Hazard chevrons along the seam.
    for (const dz of [-1.8, -0.9, 0, 0.9, 1.8]) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.28), stripeMaterial);
      stripe.position.set(-side * (leafR - 0.4), 0.31, dz);
      stripe.rotation.y = side * 0.6;
      hinge.add(stripe);
    }
    // A steel hinge bar along the outer edge.
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 2.2), kit.materialFor('steel'));
    bar.position.set(-side * 0.25, 0.2, 0);
    hinge.add(bar);
    kit.group.add(hinge);
    return { hinge, side };
  });

  // Hydraulic power unit (+x) with its rams up to the door hinge.
  box(0.9, 0.9, 1.8, S.x + S.rim + 0.45, 0.45, S.z, 'hullPaint');
  for (const dz of [-0.5, 0.5]) {
    strut({ x: S.x + S.rim + 0.3, y: 0.9, z: S.z + dz }, { x: S.x + S.rim - 0.2, y: S.rimHeight + 0.25, z: S.z + dz }, 0.07, 'steel', 8);
  }
  box(0.4, 0.4, 0.06, S.x + S.rim + 0.92, 0.6, S.z + 0.3, 'console');
  // Vent stack (−x).
  cylinder(0.4, 3.2, S.x - S.rim - 0.55, 0, S.z, 'steel', 20);
  cylinder(0.5, 0.25, S.x - S.rim - 0.55, 3.2, S.z, 'rust', 20, 0.3);
  for (let i = 0; i < 4; i++) box(0.05, 0.05, 0.6, S.x - S.rim - 0.97, 1.4 + i * 0.25, S.z, 'pit');
  // Crew hatch (+z): a concrete box, the round hatch and its wheel, a ladder hoop.
  box(1.3, 0.55, 1.0, S.x, 0.275, S.z + S.rim + 0.4, 'concrete');
  cylinder(0.42, 0.08, S.x, 0.55, S.z + S.rim + 0.4, 'steel', 24);
  add(new THREE.TorusGeometry(0.22, 0.03, 8, 20), 'hullAccent', S.x, 0.72, S.z + S.rim + 0.4, Math.PI / 2);
  strut({ x: S.x - 0.3, y: 0.55, z: S.z + S.rim + 0.85 }, { x: S.x - 0.3, y: 1.4, z: S.z + S.rim + 0.85 }, 0.025, 'steel');
  strut({ x: S.x + 0.3, y: 0.55, z: S.z + S.rim + 0.85 }, { x: S.x + 0.3, y: 1.4, z: S.z + S.rim + 0.85 }, 0.025, 'steel');
  strut({ x: S.x - 0.3, y: 1.4, z: S.z + S.rim + 0.85 }, { x: S.x + 0.3, y: 1.4, z: S.z + S.rim + 0.85 }, 0.025, 'steel');

  // The remote generator, its cable run along the ground to the power unit.
  box(1.8, 0.12, 1.0, Gen.x, 0.06, Gen.z, 'steel');
  box(1.6, 1.05, 0.9, Gen.x, 0.645, Gen.z, 'hullPaint');
  for (let i = 0; i < 6; i++) box(0.03, 0.55, 0.02, Gen.x - 0.5 + i * 0.2, 0.7, Gen.z + 0.46, 'steel');
  cylinder(0.06, 0.7, Gen.x + 0.55, 1.17, Gen.z - 0.2, 'engine', 8);
  strut({ x: Gen.x - 0.9, y: 0.08, z: Gen.z - 0.2 }, { x: S.x + S.rim + 0.9, y: 0.08, z: S.z + 0.6 }, 0.04, 'cable', 5);
  // Fuel stand: a tank on legs and a hose run to the collar.
  cylinder(0.32, 1.0, F.x, 0.35, F.z, 'hullAccent', 16);
  for (const [dx, dz] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) box(0.06, 0.4, 0.06, F.x + dx, 0.2, F.z + dz, 'steel');
  box(0.2, 0.2, 0.2, F.x + 0.38, 1.0, F.z, 'steel');
  strut({ x: F.x + 0.4, y: 0.1, z: F.z }, { x: S.x - S.rim, y: 0.1, z: S.z + 0.4 }, 0.05, 'engine', 6);

  kit.hut(H);
  kit.decor('Barrel_01', F.x - 0.9, F.z + 0.7, 0.4);
  kit.decor('Barrel_01', F.x - 1.0, F.z - 0.3, 1.9);
  kit.decor('wooden_crate_02', Gen.x + 0.2, Gen.z + 1.4, 1.1);
  kit.decor('portable_generator', H.x + H.width / 2 + 0.9, H.z + 0.6, -Math.PI / 2);

  // The rocket, waiting in the shaft with its nose just under the doors.
  const base = -R.sunk - R.noseHeight - R.bodyHeight;
  kit.onVehicle(() => {
    add(new THREE.CylinderGeometry(0.5, 1.0, 1.5, 24, 1, true), 'engine', S.x, base - 0.7, S.z);
    add(new THREE.CylinderGeometry(R.radius, R.radius, R.bodyHeight, 32), 'hull', S.x, base + R.bodyHeight / 2, S.z);
    for (const h of [0.5, R.bodyHeight * 0.5, R.bodyHeight - 0.4]) {
      add(new THREE.CylinderGeometry(R.radius + 0.03, R.radius + 0.03, 0.45, 32), 'hullPaint', S.x, base + h, S.z);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      add(new THREE.BoxGeometry(0.12, 2.2, 1.0), 'hullPaint', S.x + Math.cos(a) * (R.radius + 0.4), base + 1.1, S.z + Math.sin(a) * (R.radius + 0.4), 0, Math.PI / 2 - a, 0);
    }
    add(new THREE.ConeGeometry(R.radius, R.noseHeight, 32), 'hull', S.x, base + R.bodyHeight + R.noseHeight / 2, S.z);
  });

  const vehicle = kit.vehicle;
  const doorAngle = 1.95;
  vehicle.visible = false;
  return kit.finish({
    nozzle: new THREE.Vector3(S.x, base - 1.45, S.z),
    launch: {
      camera: new THREE.Vector3(-1.2, 2.4, 9.5),
      focus: new THREE.Vector3(S.x, base + R.bodyHeight, S.z),
      minLookY: 3,
      ignitionLead: 3,
      flame: 1.05,
      smoke: 'exhaust',
      shake: 0.08,
      cinematicLead: 0,
    },
    animate(toLiftoff) {
      // Doors swing open from T−13 to T−6; the rocket only shows once they're open.
      const open = toLiftoff === null ? 0 : 1 - smooth(6, 13, toLiftoff);
      for (const { hinge, side } of doors) hinge.rotation.z = -side * open * doorAngle;
      vehicle.visible = open > 0.6;
      vehicle.position.y = toLiftoff === null ? 0 : ascentAt(6, toLiftoff);
    },
  });
}

// ---------------------------------------------------------------------------
// Sunken Pod

export function buildSunkenPod(layout: StationLayout & { walkwayLength?: number }, palette: Palette, props: ItemModels): EscapeSite {
  const kit = createSiteKit(layout, palette, props, 'sunken-pod');
  const { box, cylinder, strut, add } = kit;
  const { keel, hull: K, hold: O, pod: P, hut: H, pump, crane: C, walkway: W } = SUNKEN_POD;
  const halfB = K.beam / 2;
  const halfL = K.length / 2;
  const sea = -SUNKEN_POD.deck;

  // Hull: painted sides with a rust band at the waterline, the steel deck around the hold.
  const sideHeight = -keel;
  box(0.16, sideHeight, K.length, -halfB + 0.08, keel / 2, 0, 'hullPaint');
  box(0.16, sideHeight, K.length, halfB - 0.08, keel / 2, 0, 'hullPaint');
  box(K.beam, sideHeight, 0.16, 0, keel / 2, -halfL + 0.08, 'hullPaint');
  box(K.beam, sideHeight, 0.16, 0, keel / 2, halfL - 0.08, 'hullPaint');
  box(K.beam + 0.04, 0.45, K.length + 0.04, 0, sea + 0.05, 0, 'rust');
  const hx0 = O.x - O.width / 2;
  const hx1 = O.x + O.width / 2;
  const hz0 = O.z - O.length / 2;
  const hz1 = O.z + O.length / 2;
  const plate = (x0: number, x1: number, z0: number, z1: number) => box(x1 - x0, 0.1, z1 - z0, (x0 + x1) / 2, -0.05, (z0 + z1) / 2, 'steel');
  plate(-halfB, halfB, hz1, halfL);
  plate(-halfB, halfB, -halfL, hz0);
  plate(-halfB, hx0, hz0, hz1);
  plate(hx1, halfB, hz0, hz1);
  // Rust blooms on the deck (fixed, so every client sees the same wreck).
  for (const [x, z, w, d] of [[-2.8, 5.8, 1.6, 0.9], [2.1, -6.4, 1.2, 0.7], [-3.6, -2.2, 0.8, 1.5], [3.4, 3.2, 1.0, 1.3], [0.6, 0.4, 1.8, 0.6]] as const) {
    box(w, 0.012, d, x, 0.006, z, 'rust');
  }
  // The hold: rusted walls down to its flooded floor, a coaming lip, the steps.
  box(O.width, 0.1, O.length, O.x, O.floor - 0.05, O.z, 'rust');
  box(0.1, -O.floor, O.length, hx0 + 0.05, O.floor / 2, O.z, 'rust');
  box(0.1, -O.floor, O.length, hx1 - 0.05, O.floor / 2, O.z, 'rust');
  box(O.width, -O.floor, 0.1, O.x, O.floor / 2, hz0 + 0.05, 'rust');
  box(O.width, -O.floor, 0.1, O.x, O.floor / 2, hz1 - 0.05, 'rust');
  for (const [w, d, x, z] of [[O.width + 0.3, 0.15, O.x, hz0 - 0.07], [O.width + 0.3, 0.15, O.x, hz1 + 0.07], [0.15, O.length, hx0 - 0.07, O.z], [0.15, O.length, hx1 + 0.07, O.z]] as const) {
    box(w, 0.12, d, x, 0.06, z, 'hullAccent');
  }
  for (const step of holdSteps()) box(0.7, 0.08, 0.9, step.x, step.top - 0.04, hz1 - 0.45, 'steel');
  for (const step of holdSteps()) box(0.06, step.top - O.floor, 0.9, step.x - 0.32, (step.top + O.floor) / 2, hz1 - 0.45, 'steel');

  // Bulwarks (the stern open for the boardwalk) with a rail on top, bollards at the corners.
  const wall = 0.9;
  for (const side of [-1, 1]) box(0.16, wall, K.length, side * (halfB - 0.1), wall / 2, 0, 'hullPaint');
  box(K.beam, wall, 0.16, 0, wall / 2, -halfL + 0.1, 'hullPaint');
  const g0 = W.x - W.width / 2;
  const g1 = W.x + W.width / 2;
  box(g0 + halfB, wall, 0.16, (g0 - halfB) / 2, wall / 2, halfL - 0.1, 'hullPaint');
  box(halfB - g1, wall, 0.16, (g1 + halfB) / 2, wall / 2, halfL - 0.1, 'hullPaint');
  for (const side of [-1, 1]) box(0.24, 0.06, K.length + 0.1, side * (halfB - 0.1), wall + 0.03, 0, 'rust');
  for (const [x, z] of [[-halfB + 0.7, -halfL + 0.8], [halfB - 0.7, -halfL + 0.8], [-halfB + 0.7, halfL - 0.8]] as const) {
    cylinder(0.14, 0.45, x - 0.2, 0, z, 'rust', 12);
    cylinder(0.14, 0.45, x + 0.2, 0, z, 'rust', 12);
  }

  // The wheelhouse, with a radar mast.
  kit.hut(H, 0, 'hullPaint');
  strut({ x: H.x - 1.4, y: H.height + 0.18, z: H.z }, { x: H.x - 1.4, y: H.height + 2.2, z: H.z }, 0.05, 'steel');
  box(1.4, 0.1, 0.12, H.x - 1.4, H.height + 2.2, H.z, 'console');
  const lightMaterial = blinker(palette.station.aviation, 0.08);
  lightMaterial.position.set(H.x - 1.4, H.height + 2.35, H.z);
  kit.group.add(lightMaterial);

  // The derrick: post, boom over the hold, the falls down to the pod's lifting eye.
  cylinder(0.22, C.height, C.x, 0, C.z, 'hullAccent', 16);
  const tip = { x: P.x - 0.2, y: C.tipY, z: P.z + 0.2 };
  strut({ x: C.x, y: C.height - 0.6, z: C.z }, tip, 0.11, 'hullAccent', 8);
  strut({ x: C.x, y: C.height, z: C.z }, tip, 0.03, 'cable', 4);
  const fallTop = new THREE.Vector3(tip.x, tip.y - 0.1, tip.z);

  // The bilge pump, its hose into the hold and its discharge over the side.
  box(1.1, 0.12, 0.8, pump.x, 0.06, pump.z, 'steel');
  box(0.9, 0.6, 0.7, pump.x, 0.42, pump.z, 'hullAccent');
  cylinder(0.18, 0.7, pump.x + 0.2, 0.12, pump.z, 'steel', 14);
  strut({ x: pump.x - 0.5, y: 0.3, z: pump.z - 0.2 }, { x: hx1 - 0.2, y: 0.25, z: hz1 - 1.4 }, 0.06, 'engine', 6);
  strut({ x: hx1 - 0.2, y: 0.25, z: hz1 - 1.4 }, { x: hx1 - 0.4, y: O.floor + 0.1, z: hz1 - 1.6 }, 0.06, 'engine', 6);
  strut({ x: pump.x + 0.45, y: 0.5, z: pump.z }, { x: halfB, y: 1.0, z: pump.z }, 0.06, 'engine', 6);

  // The boardwalk to the shore: planks on pilings.
  const length = layout.walkwayLength ?? 6;
  const startZ = halfL;
  for (let z = startZ; z < startZ + length + 0.6; z += 0.32) {
    box(W.width, 0.07, 0.28, W.x, -0.035, z + 0.14, 'wood');
  }
  for (const sx of [-1, 1]) {
    box(0.14, 0.18, length + 0.6, W.x + sx * (W.width / 2 - 0.12), -0.16, startZ + (length + 0.6) / 2, 'wood');
    for (let z = startZ + 1.2; z < startZ + length + 0.6; z += 2.4) {
      cylinder(0.12, 4.2, W.x + sx * (W.width / 2 + 0.05), -4, z, 'wood', 8);
    }
  }

  kit.decor('Barrel_01', -3.4, 6.4, 0.4);
  kit.decor('Barrel_01', -2.7, 6.7, 1.3);
  kit.decor('old_military_crate', 3.2, -6.4, 0.3);
  kit.decor('wooden_crate_02', -3.5, -6.5, 1.0);

  // The pod: a squat capsule on a cradle in the hold.
  const y0 = O.floor + 0.3;
  box(2.6, 0.12, 2.6, P.x, y0 - 0.06, P.z, 'steel');
  for (const [dx, dz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]] as const) box(0.12, 0.3, 0.12, P.x + dx, O.floor + 0.15, P.z + dz, 'steel');
  kit.onVehicle(() => {
    add(new THREE.CylinderGeometry(1.15, P.radius, 1.5, 32), 'hull', P.x, y0 + 0.75, P.z);
    add(new THREE.CylinderGeometry(P.radius + 0.03, P.radius + 0.03, 0.22, 32), 'hullAccent', P.x, y0 + 0.2, P.z);
    add(new THREE.SphereGeometry(1.15, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), 'hull', P.x, y0 + 1.5, P.z);
    add(new THREE.TorusGeometry(0.2, 0.05, 8, 16), 'steel', P.x, y0 + 2.62, P.z);
    // Hatch toward the stern (+z), with its wheel.
    add(new THREE.BoxGeometry(0.8, 1.0, 0.1), 'hullAccent', P.x, y0 + 0.85, P.z + 1.32, -0.17);
    add(new THREE.TorusGeometry(0.16, 0.025, 6, 16), 'steel', P.x, y0 + 0.9, P.z + 1.4);
    // Ballast tanks (−x), oxygen bottles (+x), thruster block (−z), main nozzle underneath.
    for (const dz of [-0.35, 0.35]) add(new THREE.CylinderGeometry(0.2, 0.2, 1.1, 14), 'hullPaint', P.x - P.radius - 0.05, y0 + 0.6, P.z + dz);
    for (const dz of [-0.3, 0, 0.3]) add(new THREE.CylinderGeometry(0.11, 0.11, 0.9, 12), 'hullAccent', P.x + P.radius + 0.02, y0 + 0.7, P.z + dz);
    add(new THREE.BoxGeometry(0.9, 0.5, 0.35), 'steel', P.x, y0 + 0.35, P.z - P.radius - 0.05);
    for (const dx of [-0.25, 0.25]) add(new THREE.CylinderGeometry(0.08, 0.16, 0.25, 12, 1, true), 'engine', P.x + dx, y0 + 0.05, P.z - P.radius - 0.05);
    add(new THREE.CylinderGeometry(0.35, 0.6, 0.5, 20, 1, true), 'engine', P.x, y0 - 0.2, P.z);
  });
  // The falls from the boom tip to the lifting eye (stays behind at launch).
  const fall = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 4), kit.materialFor('cable'));
  kit.group.add(fall);
  const eye = new THREE.Vector3(P.x, y0 + 2.7, P.z);
  fall.position.copy(fallTop).add(eye).multiplyScalar(0.5);
  fall.scale.y = fallTop.distanceTo(eye);

  const vehicle = kit.vehicle;
  return kit.finish({
    nozzle: new THREE.Vector3(P.x, y0 - 0.5, P.z),
    launch: {
      camera: new THREE.Vector3(W.x, 2.1, halfL + 6),
      focus: new THREE.Vector3(P.x, y0 + 1.3, P.z),
      minLookY: 0,
      ignitionLead: 2.5,
      flame: 0.55,
      smoke: 'steam',
      shake: 0.04,
      cinematicLead: 0,
    },
    animate(toLiftoff) {
      vehicle.position.y = toLiftoff === null ? 0 : ascentAt(5.5, toLiftoff);
      fall.visible = toLiftoff === null || toLiftoff > 2.5;
    },
    update(time) {
      lightMaterial.material.emissiveIntensity = Math.sin(time * 1.7) > 0.8 ? 3 : 0.1;
    },
  });
}

// ---------------------------------------------------------------------------
// Canopy Balloon

export function buildCanopyBalloon(layout: StationLayout, palette: Palette, props: ItemModels): EscapeSite {
  const kit = createSiteKit(layout, palette, props, 'canopy-balloon');
  const { box, cylinder, strut, add } = kit;
  const { deck: D, stairs: S, hut: H, basket: K, envelope: E, gasRack: G, winch: Wn } = CANOPY_BALLOON;
  const y = D.height;
  const x0 = D.x - D.width / 2;
  const x1 = D.x + D.width / 2;
  const z0 = D.z - D.depth / 2;
  const z1 = D.z + D.depth / 2;

  // Deck: boards over joists on round posts, cross-braced.
  for (let x = x0; x < x1 - 1e-3; x += 0.25) box(0.22, 0.06, D.depth, x + 0.125, y - 0.03, D.z, 'wood');
  for (const z of [z0 + 0.3, D.z, z1 - 0.3]) box(D.width, 0.22, 0.16, D.x, y - 0.17, z, 'wood');
  const posts: [number, number][] = [];
  for (const px of [x0 + 0.3, D.x, x1 - 0.3]) for (const pz of [z0 + 0.3, z1 - 0.3]) posts.push([px, pz]);
  for (const [px, pz] of posts) cylinder(0.2, y - D.thickness, px, 0, pz, 'wood', 10);
  for (const pz of [z0 + 0.3, z1 - 0.3]) {
    strut({ x: x0 + 0.3, y: 0.6, z: pz }, { x: D.x, y: y - 0.6, z: pz }, 0.07, 'wood');
    strut({ x: x1 - 0.3, y: 0.6, z: pz }, { x: D.x, y: y - 0.6, z: pz }, 0.07, 'wood');
  }
  for (const px of [x0 + 0.3, x1 - 0.3]) strut({ x: px, y: 0.6, z: z0 + 0.3 }, { x: px, y: y - 0.6, z: z1 - 0.3 }, 0.07, 'wood');

  // Railing: posts, a top rail and a mid rail, open over the stair head.
  const g0 = S.x - S.width / 2;
  const g1 = S.x + S.width / 2;
  const railRun = (ax: number, az: number, bx: number, bz: number) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 1.4));
    for (let i = 0; i <= n; i++) {
      const px = ax + ((bx - ax) * i) / n;
      const pz = az + ((bz - az) * i) / n;
      box(0.09, 1.05, 0.09, px, y + 0.525, pz, 'wood');
    }
    for (const h of [0.5, 1.02]) strut({ x: ax, y: y + h, z: az }, { x: bx, y: y + h, z: bz }, 0.035, 'wood', 6);
  };
  railRun(x0 + 0.05, z0 + 0.05, x1 - 0.05, z0 + 0.05);
  railRun(x0 + 0.05, z0 + 0.05, x0 + 0.05, z1 - 0.05);
  railRun(x1 - 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05);
  railRun(x0 + 0.05, z1 - 0.05, g0, z1 - 0.05);
  if (x1 - g1 > 0.05) railRun(g1, z1 - 0.05, x1 - 0.05, z1 - 0.05);

  // The stair: open treads on two stringers, handrails both sides.
  const steps = canopyStairs();
  for (const step of steps) box(S.width, 0.06, S.run, S.x, step.top - 0.03, step.z, 'wood');
  const foot = steps[0]!;
  const head = steps[steps.length - 1]!;
  for (const sx of [-1, 1]) {
    const x = S.x + sx * (S.width / 2 + 0.04);
    strut({ x, y: 0, z: foot.z + S.run / 2 }, { x, y: y, z: head.z - S.run / 2 }, 0.06, 'wood', 6);
    strut({ x, y: 1.0, z: foot.z + S.run / 2 }, { x, y: y + 1.0, z: head.z - S.run / 2 }, 0.03, 'wood', 6);
    box(0.08, 1.0, 0.08, x, 0.5, foot.z + S.run / 2, 'wood');
  }

  // The lab hut on the deck, with a solar panel and a weather mast.
  kit.hut(H, y, 'wood');
  add(new THREE.BoxGeometry(1.6, 0.05, 1.0), 'pit', H.x - 1.2, y + H.height + 0.45, H.z + 0.4, -0.5);
  box(0.06, 0.45, 0.06, H.x - 1.2, y + H.height + 0.3, H.z, 'steel');
  strut({ x: H.x + 2.2, y: y + H.height + 0.18, z: H.z - 1.5 }, { x: H.x + 2.2, y: y + H.height + 2.4, z: H.z - 1.5 }, 0.03, 'steel');
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    strut({ x: H.x + 2.2, y: y + H.height + 2.4, z: H.z - 1.5 }, { x: H.x + 2.2 + Math.cos(a) * 0.3, y: y + H.height + 2.4, z: H.z - 1.5 + Math.sin(a) * 0.3 }, 0.012, 'steel', 4);
  }

  // Gas cylinder rack at the stair foot, a hose up to the deck and over to the basket.
  box(2.4, 0.1, 0.8, G.x, 0.05, G.z, 'steel');
  box(2.4, 0.08, 0.08, G.x, 1.5, G.z - 0.36, 'steel');
  for (const dx of [-1.15, 1.15]) box(0.08, 1.7, 0.8, G.x + dx, 0.85, G.z, 'steel');
  for (let i = 0; i < 6; i++) {
    const cx = G.x - 0.9 + i * 0.36;
    cylinder(0.14, 1.3, cx, 0.1, G.z - 0.1, 'hullAccent', 12);
    cylinder(0.05, 0.12, cx, 1.4, G.z - 0.1, 'steel', 8);
  }
  const hose = [
    { x: G.x + 0.9, y: 1.55, z: G.z - 0.1 },
    { x: x0 + 1.2, y: y - 0.3, z: z1 + 0.05 },
    { x: K.x - 1.0, y: y + 0.15, z: K.z + 0.6 },
  ];
  strut(hose[0]!, hose[1]!, 0.04, 'engine', 5);
  strut(hose[1]!, hose[2]!, 0.04, 'engine', 5);

  // The tether winch: a drum on its frame; the tether runs to the basket until it's cast off.
  box(1.0, 0.12, 1.2, Wn.x, y + 0.06, Wn.z, 'steel');
  for (const dz of [-0.5, 0.5]) box(0.8, 0.7, 0.08, Wn.x, y + 0.45, Wn.z + dz, 'hullPaint');
  add(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 18), 'cable', Wn.x, y + 0.55, Wn.z, Math.PI / 2);
  box(0.3, 0.3, 0.2, Wn.x - 0.45, y + 0.3, Wn.z + 0.25, 'console');
  const tether = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 4), kit.materialFor('cable'));
  const tetherFrom = new THREE.Vector3(Wn.x - 0.2, y + 0.75, Wn.z);
  const tetherTo = new THREE.Vector3(K.x + K.size / 2, y + K.height, K.z - K.size / 2);
  tether.position.copy(tetherFrom).add(tetherTo).multiplyScalar(0.5);
  tether.scale.y = tetherFrom.distanceTo(tetherTo);
  tether.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tetherTo.clone().sub(tetherFrom).normalize());
  kit.group.add(tether);

  kit.decor('wooden_crate_02', x0 + 1.0, z1 - 1.0, 0.3, y);
  kit.decor('old_military_crate', G.x - 2.0, G.z + 0.4, 1.2);
  kit.decor('Barrel_01', x0 + 0.8, z0 + 0.9, 0.8);

  // The balloon: wicker basket with a wooden rim, uprights to the burner frame, the load ring.
  const top = y + K.height;
  const mouthY = y + E.lift;
  kit.onVehicle(() => {
    box(K.size, K.height, K.size, K.x, y + K.height / 2, K.z, 'wicker');
    for (const [w, d, dx, dz] of [[K.size + 0.1, 0.1, 0, -K.size / 2], [K.size + 0.1, 0.1, 0, K.size / 2], [0.1, K.size, -K.size / 2, 0], [0.1, K.size, K.size / 2, 0]] as const) {
      box(w, 0.1, d, K.x + dx, top, K.z + dz, 'wood');
    }
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      strut({ x: K.x + sx * (K.size / 2 - 0.05), y: top, z: K.z + sz * (K.size / 2 - 0.05) }, { x: K.x + sx * 0.35, y: top + 1.1, z: K.z + sz * 0.35 }, 0.025, 'steel');
      // Suspension lines from the frame to the envelope mouth.
      strut({ x: K.x + sx * 0.35, y: top + 1.1, z: K.z + sz * 0.35 }, { x: K.x + sx * 0.7, y: mouthY, z: K.z + sz * 0.7 }, 0.012, 'cable', 4);
    }
    box(0.8, 0.06, 0.8, K.x, top + 1.1, K.z, 'steel');
    cylinder(0.2, 0.4, K.x, top + 1.15, K.z, 'steel', 14);
    add(new THREE.TorusGeometry(0.28, 0.04, 6, 18), 'engine', K.x, top + 1.3, K.z, Math.PI / 2);
    // Two small gas bottles strapped in a corner of the basket.
    for (const dx of [-0.45, -0.15]) cylinder(0.11, 0.9, K.x + dx, y + 0.1, K.z - 0.45, 'hullAccent', 10);
  });

  // The envelope: a lathed teardrop in gores (not merged: it fills).
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const h = t * E.height;
    // Narrow mouth, widest about 60% up, a rounded crown.
    const r = t < 0.6 ? THREE.MathUtils.lerp(0.75, E.radius, Math.sin((t / 0.6) * (Math.PI / 2)) ** 1.3) : E.radius * Math.sqrt(Math.max(0, 1 - ((t - 0.6) / 0.4) ** 2));
    profile.push(new THREE.Vector2(Math.max(r, 0.001), h));
  }
  const envelope = new THREE.Group();
  envelope.position.set(K.x, mouthY, K.z);
  const gores = 16;
  for (let i = 0; i < gores; i++) {
    const geometry = new THREE.LatheGeometry(profile, 3, (i / gores) * Math.PI * 2, (Math.PI * 2) / gores);
    const mesh = new THREE.Mesh(geometry, kit.materialFor(i % 4 === 0 ? 'canvasStripe' : 'canvas'));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    envelope.add(mesh);
  }
  kit.vehicle.add(envelope);

  // The burner flame: short bursts once the balloon is filling.
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: palette.station.flame,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.4, 12, 1, true), flameMaterial);
  flame.position.set(K.x, top + 2.0, K.z);
  const glow = new THREE.PointLight(palette.station.flame, 0, 14, 1.8);
  glow.position.set(K.x, top + 1.8, K.z);
  kit.vehicle.add(flame, glow);

  const vehicle = kit.vehicle;
  let ready = false;
  /** 0 = limp, 1 = full. */
  let fill = 0;
  let burst = 0;
  const applyFill = () => {
    const f = fill;
    envelope.scale.set(0.35 + 0.65 * f, 0.28 + 0.72 * f, 0.35 + 0.65 * f);
    // Limp, it slumps over to one side.
    envelope.rotation.z = (1 - f) * 0.9;
    envelope.position.x = K.x + (1 - f) * 1.2;
  };
  applyFill();

  return kit.finish({
    nozzle: new THREE.Vector3(K.x, top + 1.2, K.z),
    launch: {
      camera: new THREE.Vector3(-1, y + 1.7, z1 - 0.6),
      focus: new THREE.Vector3(K.x, mouthY + 3, K.z),
      minLookY: y,
      ignitionLead: 0,
      flame: 0,
      smoke: 'none',
      shake: 0,
      cinematicLead: 0,
    },
    setAllFixed(fixed) {
      ready = fixed;
    },
    animate(toLiftoff, dt, time) {
      const launching = toLiftoff !== null;
      const target = ready || launching ? 1 : 0;
      fill += (target - fill) * (1 - Math.exp(-dt / 2.5));
      applyFill();
      // Burner: bursts while filling and through the launch.
      const firing = (target === 1 && fill < 0.98) || launching;
      burst = firing ? (Math.sin(time * 1.3) > -0.2 ? 1 : 0) : 0;
      flame.visible = burst > 0;
      flame.scale.y = 0.8 + Math.random() * 0.4;
      glow.intensity = burst * 120;
      tether.visible = toLiftoff === null || toLiftoff > 0.3;
      if (toLiftoff === null) {
        vehicle.position.set(0, 0, 0);
        vehicle.rotation.set(0, 0, 0);
        return;
      }
      const t = Math.max(0, -toLiftoff);
      vehicle.position.set(t * t * 0.08, ascentAt(1.1, toLiftoff), -t * t * 0.05);
      vehicle.rotation.z = Math.sin(time * 0.9) * 0.02 * Math.min(1, t);
    },
  });
}
