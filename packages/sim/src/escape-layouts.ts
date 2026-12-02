import { CONTROL_HUT, createLayoutBuilder } from './site-kit.ts';
import { arrivalYaw, type StationLayout } from './summit-station.ts';
import { SEA_LEVEL, type SiteSlot, type Terrain, type Vec3 } from './terrain.ts';

/**
 * Layouts of the escapes after the Summit Space Station (§4, Phase 6): where
 * each structure stands, its colliders and repair spots, in the site's local
 * frame (+z toward where the trail arrives, y up from the pad). Every site has
 * a control hut, where players inspect it. The client draws each one from
 * these numbers, so they live here.
 */

/** Radio Mast (§4 #5): a guyed lattice mast on a hilltop, an equipment hut, and a landing pad for the pickup drone. */
export const RADIO_MAST = {
  mast: { x: 5, z: -3, width: 1.4, height: 26, section: 2 },
  /** Guy anchors: distance from the mast, directions (radians, local), and the heights the wires leave the mast. */
  guys: { distance: 4.6, angles: [Math.PI / 2, (Math.PI * 7) / 6, (Math.PI * 11) / 6], heights: [9, 17, 25] },
  pad: { x: -3.6, z: -3.4, radius: 3.8, height: 0.12 },
  hut: { x: -4.5, z: 5, ...CONTROL_HUT },
  generator: { x: -0.6, z: 4.6 },
  beacon: { x: -2.4, z: 0.8 },
} as const;

/** Cliffside Silo (§4 #2): a concrete shaft on a sea-cliff top under blast doors, the rocket inside. */
export const SILO = {
  shaft: { x: 0, z: -2.5, radius: 2.4, rim: 3.3, rimHeight: 0.9 },
  rocket: { radius: 1.1, bodyHeight: 11, noseHeight: 3.6, /** Nose tip this far below the pad. */ sunk: 0.5 },
  hut: { x: -4.6, z: 4.6, ...CONTROL_HUT },
  generator: { x: 5.4, z: 3.8 },
  fuelStand: { x: -4.6, z: -2.4 },
} as const;

/** Sunken Pod (§4 #3): a wreck settled in the lagoon, the escape pod in its flooded hold, a boardwalk to the shore. */
export const SUNKEN_POD = {
  /** Deck height above the sea (the site's local y = 0 is the deck). */
  deck: 0.5,
  /** Hull bottom, below the deck. */
  keel: -4.5,
  hull: { length: 15, beam: 9 },
  /** The flooded hold: an open well in the deck, forward; its floor is `floor` below the deck. */
  hold: { x: 0, z: -3.6, width: 5, length: 4.6, floor: -1.4 },
  pod: { x: 0, z: -3.6, radius: 1.45, height: 2.5 },
  hut: { x: -1.2, z: 3.4, width: 5, depth: 3.6, height: 2.6, wall: 0.18, door: 1.2, doorHeight: 2.1 },
  pump: { x: 3.2, z: 0.6 },
  /** The derrick that lowered the pod in: its post, and where the boom tip hangs. */
  crane: { x: -3.4, z: -0.6, height: 4.6, tipY: 6.2 },
  walkway: { x: 3.2, width: 1.8 },
} as const;

/** Canopy Balloon (§4 #7): a treetop research lab on stilts; the gas balloon launches from its deck. */
export const CANOPY_BALLOON = {
  deck: { x: 1, z: -2, width: 12.5, depth: 9.5, height: 5.4, thickness: 0.3 },
  stairs: { x: 6.2, width: 1.4, rise: 0.3, run: 0.34 },
  hut: { x: -2, z: -3.9, ...CONTROL_HUT, width: 5.4, depth: 4.2 },
  basket: { x: 4.1, z: -2.6, size: 1.6, height: 1.1 },
  envelope: { radius: 4.6, height: 11, /** Envelope bottom above the basket floor. */ lift: 2.8 },
  gasRack: { x: -2.6, z: 4.4 },
  winch: { x: 5.6, z: -6 },
} as const;

/** A second rack on a hut's right wall (mirrors the power rack). */
export const rightRack = (H: { x: number; z: number; width: number }) => ({ x: H.x + H.width / 2 - 0.45, z: H.z - 0.3 });

export function radioMastLayout(terrain: Terrain, site: SiteSlot): StationLayout {
  const kit = createLayoutBuilder(site, arrivalYaw(terrain, site));
  const { box, cylinder, spot } = kit;
  const { mast: M, guys: G, pad: P, hut: H, generator: Gen, beacon: B } = RADIO_MAST;

  kit.hut(H);
  // The transmitter cabinet against the hut's right wall.
  const tx = rightRack(H);
  box(0.6, 1.9, 1.2, tx.x, 0.95, tx.z);
  spot('transmitter', { x: tx.x - 0.31, y: 1.2, z: tx.z }, { x: tx.x - 0.31, y: 1.75, z: tx.z - 0.45 });

  // Mast on its footing, the junction box at its foot (+z) and the feed line coming down its −x face.
  box(M.width + 0.6, M.height, M.width + 0.6, M.x, M.height / 2, M.z);
  spot('mast_junction', { x: M.x, y: 1.0, z: M.z + M.width / 2 + 0.55 }, { x: M.x + 0.4, y: 1.45, z: M.z + M.width / 2 + 0.5 });
  spot('feed_line', { x: M.x - M.width / 2 - 0.5, y: 1.3, z: M.z }, { x: M.x - M.width / 2 - 0.45, y: 1.8, z: M.z + 0.45 });
  // Guy anchors: concrete blocks; the first has the tensioner.
  G.angles.forEach((a, i) => {
    const ax = M.x + Math.cos(a) * G.distance;
    const az = M.z + Math.sin(a) * G.distance;
    box(0.9, 0.5, 0.9, ax, 0.25, az);
    if (i === 0) spot('guy_tensioner', { x: ax, y: 0.8, z: az - 0.3 }, { x: ax + 0.35, y: 0.75, z: az + 0.35 });
  });

  // Generator between the hut and the pad.
  box(1.5, 1.0, 0.9, Gen.x, 0.5, Gen.z);
  spot('generator', { x: Gen.x, y: 0.8, z: Gen.z + 0.55 }, { x: Gen.x + 0.55, y: 1.15, z: Gen.z + 0.4 });

  // Landing pad (flush, walkable) and the beacon post at its edge: call the drone here.
  cylinder(P.x, P.z, P.radius, P.height);
  box(0.3, 1.3, 0.3, B.x, 0.65, B.z);
  spot('beacon', { x: B.x, y: 1.1, z: B.z + 0.25 }, { x: B.x, y: 1.45, z: B.z });

  return kit.build();
}

export function siloLayout(terrain: Terrain, site: SiteSlot): StationLayout {
  const kit = createLayoutBuilder(site, arrivalYaw(terrain, site));
  const { box, cylinder, spot } = kit;
  const { shaft: S, hut: H, generator: Gen, fuelStand: F } = SILO;

  kit.hut(H);
  // The shaft's concrete collar (waist high, a wall), hydraulic rams (+x), vent stack (−x), crew hatch (+z).
  cylinder(S.x, S.z, S.rim, S.rimHeight);
  box(0.9, 0.9, 1.8, S.x + S.rim + 0.45, 0.45, S.z);
  spot('door_hydraulics', { x: S.x + S.rim + 0.95, y: 0.7, z: S.z }, { x: S.x + S.rim + 0.95, y: 1.05, z: S.z + 0.6 });
  cylinder(S.x - S.rim - 0.55, S.z, 0.4, 3.2);
  spot('silo_vent', { x: S.x - S.rim - 1.0, y: 1.1, z: S.z }, { x: S.x - S.rim - 0.95, y: 1.6, z: S.z + 0.4 });
  box(1.3, 0.55, 1.0, S.x, 0.275, S.z + S.rim + 0.4);
  spot('crew_hatch', { x: S.x, y: 0.8, z: S.z + S.rim + 0.75 }, { x: S.x + 0.6, y: 0.9, z: S.z + S.rim + 0.8 });

  // The remote generator that drives the blast doors, and the fuel stand.
  box(1.8, 1.2, 1.0, Gen.x, 0.6, Gen.z);
  spot('generator', { x: Gen.x - 1.0, y: 0.8, z: Gen.z }, { x: Gen.x - 0.95, y: 1.3, z: Gen.z + 0.35 });
  box(0.7, 1.4, 0.7, F.x, 0.7, F.z);
  spot('fuel_line', { x: F.x + 0.45, y: 1.0, z: F.z }, { x: F.x + 0.4, y: 1.5, z: F.z + 0.3 });

  return kit.build();
}

/** Lagoon slot: its center and where the trail reaches the water. */
export type LagoonSlot = SiteSlot & { readonly shore: Vec3 };

/** Steps down into the pod's hold, along its +z wall from the +x side: [center x, top]. */
export function holdSteps(): { x: number; top: number }[] {
  const O = SUNKEN_POD.hold;
  const x1 = O.x + O.width / 2;
  return [1, 2, 3].map((i) => ({ x: x1 - 0.35 - (i - 1) * 0.7, top: (O.floor * i) / 4 }));
}

/**
 * The wreck sits in the middle of the lagoon, bow away from the shore; the
 * boardwalk runs from its stern toward the shore until the ground comes up
 * to the deck.
 */
export function sunkenPodLayout(terrain: Terrain, site: LagoonSlot): StationLayout & { walkwayLength: number } {
  const { deck, keel, hull: K, hold: O, pod: P, hut: H, pump, crane: C, walkway: W } = SUNKEN_POD;
  const center = { x: site.x, y: SEA_LEVEL + deck, z: site.z };
  const yaw = Math.atan2(site.shore.x - site.x, site.shore.z - site.z);
  const kit = createLayoutBuilder(center, yaw);
  const { box, cylinder, spot } = kit;
  const halfB = K.beam / 2;
  const halfL = K.length / 2;

  // The deck around the open hold: four slabs reaching down to the keel.
  const slab = (x0: number, x1: number, z0: number, z1: number, top = 0) =>
    box(x1 - x0, top - keel, z1 - z0, (x0 + x1) / 2, (top + keel) / 2, (z0 + z1) / 2);
  const hx0 = O.x - O.width / 2;
  const hx1 = O.x + O.width / 2;
  const hz0 = O.z - O.length / 2;
  const hz1 = O.z + O.length / 2;
  slab(-halfB, halfB, hz1, halfL);
  slab(-halfB, halfB, -halfL, hz0);
  slab(-halfB, hx0, hz0, hz1);
  slab(hx1, halfB, hz0, hz1);
  // The hold floor (flooded knee-deep) and the steps back up out of it.
  slab(hx0, hx1, hz0, hz1, O.floor);
  for (const step of holdSteps()) box(0.7, step.top - keel, 0.9, step.x, (step.top + keel) / 2, hz1 - 0.45);
  // Bulwarks: both sides and the bow, the stern open where the boardwalk joins.
  const wall = 0.9;
  for (const side of [-1, 1]) box(0.2, wall, K.length, side * (halfB - 0.1), wall / 2, 0);
  box(K.beam, wall, 0.2, 0, wall / 2, -halfL + 0.1);
  const g0 = W.x - W.width / 2;
  const g1 = W.x + W.width / 2;
  box(g0 + halfB, wall, 0.2, (g0 - halfB) / 2, wall / 2, halfL - 0.1);
  if (halfB - g1 > 0.05) box(halfB - g1, wall, 0.2, (g1 + halfB) / 2, wall / 2, halfL - 0.1);

  kit.hut(H);
  cylinder(C.x, C.z, 0.22, C.height);

  // The boardwalk to the shore, out from the stern.
  let length = 4;
  for (let u = 2; u < 90; u += 1) {
    const p = kit.toWorld({ x: W.x, y: 0, z: halfL + u });
    length = u;
    if (terrain.heightAt(p.x, p.z) > center.y - 0.3) break;
  }
  box(W.width, -keel, length + 0.6, W.x, keel / 2, halfL + length / 2);

  // The pod in the hold: hatch toward the stern (+z), ballast valve (−x), thruster (−z), oxygen (+x).
  cylinder(P.x, P.z, P.radius, P.height + 0.2, O.floor);
  spot('hatch', { x: P.x, y: 0.4, z: P.z + P.radius + 0.25 }, { x: P.x + 0.55, y: 0.85, z: P.z + P.radius + 0.1 }, true);
  spot('ballast_valve', { x: P.x - P.radius - 0.35, y: 0.1, z: P.z }, { x: P.x - P.radius - 0.2, y: 0.55, z: P.z + 0.45 }, true);
  spot('thruster', { x: P.x, y: -0.2, z: P.z - P.radius - 0.35 }, { x: P.x + 0.5, y: 0.2, z: P.z - P.radius - 0.2 }, true);
  spot('oxygen', { x: P.x + P.radius + 0.35, y: 0.3, z: P.z }, { x: P.x + P.radius + 0.2, y: 0.75, z: P.z - 0.45 }, true);

  // The bilge pump amidships, pumping the hold out.
  box(1.1, 0.8, 0.8, pump.x, 0.4, pump.z);
  spot('bilge_pump', { x: pump.x - 0.7, y: 0.7, z: pump.z }, { x: pump.x - 0.55, y: 1.05, z: pump.z + 0.35 });

  return { ...kit.build(), walkwayLength: length };
}

/** Steps of the canopy lab's stair, bottom first: center z and top height. */
export function canopyStairs(): { z: number; top: number }[] {
  const { deck: D, stairs: S } = CANOPY_BALLOON;
  const count = Math.round(D.height / S.rise);
  const start = D.z + D.depth / 2;
  return Array.from({ length: count }, (_, i) => ({ z: start + (count - i - 0.5) * S.run, top: ((i + 1) * D.height) / count }));
}

export function canopyBalloonLayout(terrain: Terrain, site: SiteSlot): StationLayout {
  const kit = createLayoutBuilder(site, arrivalYaw(terrain, site));
  const { box, cylinder, spot } = kit;
  const { deck: D, stairs: S, hut: H, basket: K, gasRack: G, winch: Wn } = CANOPY_BALLOON;
  const y = D.height;
  const x0 = D.x - D.width / 2;
  const x1 = D.x + D.width / 2;
  const z0 = D.z - D.depth / 2;
  const z1 = D.z + D.depth / 2;

  // Deck on posts (walk underneath), railings except over the stair head.
  box(D.width, D.thickness, D.depth, D.x, y - D.thickness / 2, D.z);
  for (const px of [x0 + 0.3, D.x, x1 - 0.3]) for (const pz of [z0 + 0.3, z1 - 0.3]) cylinder(px, pz, 0.2, y - D.thickness);
  const rail = 1.05;
  box(D.width, rail, 0.1, D.x, y + rail / 2, z0 + 0.05);
  box(0.1, rail, D.depth, x0 + 0.05, y + rail / 2, D.z);
  box(0.1, rail, D.depth, x1 - 0.05, y + rail / 2, D.z);
  const g0 = S.x - S.width / 2;
  const g1 = S.x + S.width / 2;
  box(g0 - x0, rail, 0.1, (x0 + g0) / 2, y + rail / 2, z1 - 0.05);
  if (x1 - g1 > 0.05) box(x1 - g1, rail, 0.1, (g1 + x1) / 2, y + rail / 2, z1 - 0.05);

  // The stair down toward the trail: solid steps.
  for (const step of canopyStairs()) box(S.width, step.top, S.run + 0.01, S.x, step.top / 2, step.z);

  kit.hut(H, y);

  // The balloon basket on the deck, the burner over it (−x side), the envelope's crown line (−z).
  box(K.size, K.height, K.size, K.x, y + K.height / 2, K.z);
  spot('basket', { x: K.x, y: y + 0.9, z: K.z + K.size / 2 + 0.3 }, { x: K.x + 0.55, y: y + K.height + 0.1, z: K.z + K.size / 2 + 0.05 }, true);
  spot('burner', { x: K.x - K.size / 2 - 0.3, y: y + 1.4, z: K.z }, { x: K.x - K.size / 2 - 0.05, y: y + 1.5, z: K.z + 0.5 }, true);
  spot('envelope', { x: K.x, y: y + 1.2, z: K.z - K.size / 2 - 0.5 }, { x: K.x + 0.5, y: y + 1.3, z: K.z - K.size / 2 - 0.05 }, true);

  // The tether winch on the deck; the gas cylinder rack on the ground by the stair foot.
  box(1.0, 0.9, 1.2, Wn.x, y + 0.45, Wn.z);
  spot('tether_winch', { x: Wn.x - 0.75, y: y + 0.8, z: Wn.z }, { x: Wn.x - 0.55, y: y + 1.1, z: Wn.z + 0.5 });
  box(2.4, 1.7, 0.8, G.x, 0.85, G.z);
  spot('gas_rack', { x: G.x, y: 1.0, z: G.z + 0.65 }, { x: G.x + 0.95, y: 1.8, z: G.z + 0.45 });

  return kit.build();
}
