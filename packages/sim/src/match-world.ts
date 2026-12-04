import { createCollisionWorld, type CollisionWorld, type StaticBox, type StaticCylinder } from './collision.ts';
import { parkBike, type BikeState } from './bike.ts';
import { placeHorses, type HorseState } from './horse.ts';
import { planMarina, type MarinaLayout } from './marina.ts';
import { createRng } from './rng.ts';
import { deriveSeed } from './noise.ts';
import { scatterLayer, type ScatterLayer } from './scatter.ts';
import { ESCAPES_PER_MATCH, planEscapes, siteLayout, type EscapeSiteRule, type SiteLayout } from './escape-sites.ts';
import type { SpawnPoint, Terrain } from './terrain.ts';
import type { Archipelago } from './archipelago.ts';
import { PLACE_KINDS, planPlaces, type Place, type PlaceKind } from './places.ts';
import { ALL_FEATURES, type WorldFeatures } from './features.ts';
import { SUNKEN_POD } from './escape-layouts.ts';
import { planShore, type ShoreAvoid, type ShorePiece } from './shore.ts';

/**
 * Everything solid in a match, built the same way on the server and the
 * client from the seed and content: trunks and boulders from the vegetation
 * scatter, the escape site, and the spawn trailheads kept clear.
 */

/** A vegetation layer, with the solid core players bump into (scaled per instance). */
export interface SolidLayer extends ScatterLayer {
  readonly collider?: { readonly radius: number; readonly height: number } | undefined;
}

export interface Clearing {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** A content vegetation set, as far as the world's colliders care. */
export interface SolidSet {
  readonly id: string;
  readonly layers: readonly SolidLayer[];
}

export interface MatchWorld {
  readonly archipelago: Archipelago;
  /** This match's escape sites (§4: a seeded subset, one per island slot). */
  readonly sites: readonly SiteLayout[];
  /** Where vegetation doesn't grow: trailheads and the escape pads. */
  readonly clearings: readonly Clearing[];
  readonly spawns: readonly SpawnPoint[];
  /** One pier and boat per island that has a fitting beach. */
  readonly marinas: readonly Marina[];
  /** Huts, outposts and bunkers with loot (§Phase 8). */
  readonly places: readonly Place[];
  /** Lagoon boulders and driftwood. */
  readonly shore: readonly ShorePiece[];
  /** Horses beside the paths, where they're left at the start. */
  readonly horses: readonly IslandHorse[];
  readonly collision: CollisionWorld;
}

export interface IslandHorse {
  /** Index into `archipelago.islands`. */
  readonly island: number;
  readonly state: HorseState;
}

export interface Marina {
  /** Index into `archipelago.islands`. */
  readonly island: number;
  readonly layout: MarinaLayout;
  /** The island's dirt bike, parked at the top of the beach by the pier. */
  readonly bike: BikeState | null;
}

/** Beach trailheads, each facing up its trail: where players land. */
export function spawnPoints(terrain: Terrain): SpawnPoint[] {
  const starts = terrain.trails.trails.filter((t) => (t.kind === 'main' || t.kind === 'trailhead') && t.points.length > 1);
  if (starts.length === 0) {
    const { x, z } = terrain.center;
    return [{ x, y: terrain.heightAt(x, z), z, yaw: 0 }];
  }
  return starts.map((trail) => {
    const start = trail.points[0]!;
    const ahead = trail.points[Math.min(10, trail.points.length - 1)]!;
    return {
      x: start.x,
      y: terrain.heightAt(start.x, start.z),
      z: start.z,
      // Camera yaw: 0 looks down -z, positive turns toward -x.
      yaw: Math.atan2(-(ahead.x - start.x), -(ahead.z - start.z)),
    };
  });
}

/**
 * Spawn for a seat (§Phase 4 "random spawns"): a trailhead picked from the
 * match seed, nudged sideways so players sharing a trailhead don't overlap.
 */
export function spawnFor(spawns: readonly SpawnPoint[], matchSeed: number, seat: number): SpawnPoint {
  const rng = createRng(deriveSeed(matchSeed, 7000 + seat));
  const base = rng.pick(spawns);
  const side = (rng.next() - 0.5) * 6;
  return { ...base, x: base.x + Math.cos(base.yaw) * side, z: base.z - Math.sin(base.yaw) * side };
}

export function vegetationSolids(terrain: Terrain, layers: readonly SolidLayer[], clearings: readonly Clearing[]): StaticCylinder[] {
  const solids: StaticCylinder[] = [];
  layers.forEach((layer, index) => {
    const collider = layer.collider;
    if (!collider) return;
    for (const p of scatterLayer(terrain, layer, index)) {
      if (clearings.some((c) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < c.radius ** 2)) continue;
      solids.push({ x: p.x, y: p.y, z: p.z, radius: collider.radius * p.scale, height: collider.height * p.scale });
    }
  });
  return solids;
}

/** Level pads and their margins, where nothing grows. */
export function siteClearings(terrain: Terrain): Clearing[] {
  const { summit, cliff, canopy } = terrain.sites;
  const out: Clearing[] = [{ x: summit.x, z: summit.z, radius: summit.radius + 3 }];
  if (cliff) out.push({ x: cliff.x, z: cliff.z, radius: cliff.radius + 3 });
  if (canopy) out.push({ x: canopy.x, z: canopy.z, radius: canopy.radius + 2 });
  return out;
}

export function createMatchWorld(
  archipelago: Archipelago,
  sets: readonly SolidSet[],
  escapes: readonly EscapeSiteRule[] = [],
  escapeCount = ESCAPES_PER_MATCH,
  features: WorldFeatures = ALL_FEATURES,
): MatchWorld {
  const sites = features.escapes
    ? planEscapes(archipelago, escapes, archipelago.seed, escapeCount).map((p) => siteLayout(p, archipelago.islands[p.island]!.terrain))
    : [];
  const marinas: Marina[] = [];
  for (const island of archipelago.islands) {
    const layout = planMarina(island.terrain);
    if (layout) marinas.push({ island: island.index, layout, bike: features.bikes ? parkBike(island.terrain, layout, spawnPoints(island.terrain)) : null });
  }
  const horses: IslandHorse[] = features.horses
    ? archipelago.islands.flatMap((island) =>
        placeHorses(island.terrain, island.terrain.trails.trails, deriveSeed(island.terrain.seed, 41)).map((state) => ({ island: island.index, state })),
      )
    : [];
  // Places keep away from the escape pads (all slots, used or not), piers, trailheads and the wreck's boardwalk.
  const avoid: Clearing[] = [];
  for (const island of archipelago.islands) {
    avoid.push(...siteClearings(island.terrain), ...spawnPoints(island.terrain).map((s) => ({ x: s.x, z: s.z, radius: 6 })));
    const lagoon = island.terrain.sites.lagoon;
    if (lagoon) avoid.push({ x: lagoon.shore.x, z: lagoon.shore.z, radius: 12 });
  }
  for (const m of marinas) {
    avoid.push({ x: m.layout.foot.x, z: m.layout.foot.z, radius: 10 });
    if (m.bike) avoid.push({ x: m.bike.x, z: m.bike.z, radius: 3 });
  }
  for (const h of horses) avoid.push({ x: h.state.x, z: h.state.z, radius: 4 });
  const kinds = (Object.keys(PLACE_KINDS) as PlaceKind[]).filter((k) => (k === 'rock_shelter' ? features.rockShelters : features.buildings));
  const places = planPlaces(archipelago, avoid, kinds);

  const spawns: SpawnPoint[] = [];
  const clearings: Clearing[] = [];
  const solids: StaticCylinder[] = [];
  const boxes: StaticBox[] = [...sites.flatMap((s) => s.boxes), ...marinas.flatMap((m) => m.layout.boxes), ...places.flatMap((p) => p.boxes)];
  for (const island of archipelago.islands) {
    const layout = marinas.find((m) => m.island === island.index)?.layout;
    const set = sets.find((s) => s.id === island.vegetation);
    if (!set) throw new Error(`vegetation set "${island.vegetation}" missing from content`);
    const mine = spawnPoints(island.terrain);
    const cleared = [...mine.map((s) => ({ x: s.x, z: s.z, radius: 4 })), ...siteClearings(island.terrain)];
    if (layout) cleared.push({ x: layout.foot.x - layout.dirX * 3, z: layout.foot.z - layout.dirZ * 3, radius: 6 });
    const bike = marinas.find((m) => m.island === island.index)?.bike;
    if (bike) cleared.push({ x: bike.x, z: bike.z, radius: 3.5 });
    for (const h of horses) if (h.island === island.index) cleared.push({ x: h.state.x, z: h.state.z, radius: 4 });
    for (const p of places) {
      if (p.island !== island.index) continue;
      const [hx, hz] = PLACE_KINDS[p.kind].half;
      cleared.push({ x: p.center.x, z: p.center.z, radius: Math.hypot(hx, hz) + 5 });
    }
    // Where the wreck's boardwalk lands.
    for (const site of sites) {
      if (site.island !== island.index || site.kind !== 'pod' || site.walkwayLength === undefined) continue;
      const end = site.toWorld({ x: SUNKEN_POD.walkway.x, y: 0, z: SUNKEN_POD.hull.length / 2 + site.walkwayLength });
      cleared.push({ x: end.x, z: end.z, radius: 6 });
    }
    spawns.push(...mine);
    clearings.push(...cleared);
    solids.push(...vegetationSolids(island.terrain, set.layers, cleared));
  }
  // Shore rocks and driftwood keep off the wreck and its boardwalk, the piers, the places and the trailheads.
  const shoreAvoid: ShoreAvoid[] = [...avoid, ...places.map((p) => ({ x: p.center.x, z: p.center.z, radius: Math.hypot(...PLACE_KINDS[p.kind].half) }))];
  for (const site of sites) {
    if (site.kind !== 'pod') continue;
    const halfL = SUNKEN_POD.hull.length / 2;
    for (let z = -halfL; z <= halfL + (site.walkwayLength ?? 0) + 2; z += 3) {
      const at = site.toWorld({ x: z > halfL ? SUNKEN_POD.walkway.x : 0, y: 0, z });
      shoreAvoid.push({ x: at.x, z: at.z, radius: z > halfL ? 4 : SUNKEN_POD.hull.beam / 2 + 3 });
    }
  }
  for (const m of marinas) {
    const { foot, end } = m.layout;
    for (let t = 0; t <= 1; t += 0.1) shoreAvoid.push({ x: foot.x + (end.x - foot.x) * t, z: foot.z + (end.z - foot.z) * t, radius: 7 });
  }
  const shore = planShore(archipelago, shoreAvoid);

  const collision = createCollisionWorld(
    archipelago,
    archipelago.bound,
    [...solids, ...sites.flatMap((s) => s.cylinders), ...places.flatMap((p) => p.cylinders), ...shore.cylinders],
    boxes,
  );
  return { archipelago, sites, clearings, spawns, marinas, places, shore: shore.pieces, horses, collision };
}
