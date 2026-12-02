import type { Archipelago } from './archipelago.ts';
import { deriveSeed } from './noise.ts';
import { createRng } from './rng.ts';
import { canopyBalloonLayout, radioMastLayout, siloLayout, sunkenPodLayout } from './escape-layouts.ts';
import { summitStationLayout, type StationLayout } from './summit-station.ts';
import type { SiteSlot, SiteSlotName, Terrain } from './terrain.ts';

/**
 * Where this match's escapes stand (§4 "each match spawns a random subset"):
 * the match seed picks which escapes exist and which island's slot each one
 * takes, and every escape kind lays its site out on its slot (colliders and
 * repair spots). Same seed, same escapes in the same places, on the server
 * and every client.
 */

/** Site builders; an escape definition names one (content `kind`). */
export type SiteKind = 'rocket_pad' | 'radio_mast' | 'silo' | 'pod' | 'balloon';

/** What placement needs from a content escape definition. */
export interface EscapeSiteRule {
  readonly id: string;
  readonly site: SiteSlotName;
  readonly kind: SiteKind;
}

/** How many escapes a match offers (fewer if the islands don't have the slots). */
export const ESCAPES_PER_MATCH = 3;

export interface EscapePlacement {
  readonly escape: string;
  readonly kind: SiteKind;
  /** Index into `archipelago.islands`. */
  readonly island: number;
  readonly slot: SiteSlotName;
}

/** An escape's site, laid out in the world. */
export interface SiteLayout extends StationLayout {
  readonly escape: string;
  readonly kind: SiteKind;
  readonly island: number;
  readonly slot: SiteSlotName;
  /** Radius of the level ground the site stands on. */
  readonly padRadius: number;
  /** Sunken Pod: length of the walkway from the barge to the shore. */
  readonly walkwayLength?: number;
}

function slotOf(terrain: Terrain, slot: SiteSlotName): SiteSlot | undefined {
  return terrain.sites[slot];
}

/**
 * Picks `count` escapes (seeded) and an island slot for each: a free slot of
 * the escape's kind, preferring islands without an escape yet so they spread
 * over the archipelago.
 */
export function planEscapes(
  archipelago: Pick<Archipelago, 'islands'>,
  rules: readonly EscapeSiteRule[],
  matchSeed: number,
  count = ESCAPES_PER_MATCH,
): EscapePlacement[] {
  const rng = createRng(deriveSeed(matchSeed, 9100));
  const order = [...rules];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const candidates = (rule: EscapeSiteRule) => archipelago.islands.filter((i) => slotOf(i.terrain, rule.site));
  // This match's escapes: the first `count` in seeded order that have a slot somewhere.
  const chosen = order.filter((r) => candidates(r).length > 0).slice(0, count);
  // Place the pickiest first (fewest islands with the slot), so a flexible
  // escape never takes the only island a picky one could use.
  chosen.sort((a, b) => candidates(a).length - candidates(b).length);
  const taken = new Set<string>();
  const islandsUsed = new Set<number>();
  const placed: EscapePlacement[] = [];
  for (const rule of chosen) {
    const free = candidates(rule).filter((i) => !taken.has(`${i.index}:${rule.site}`));
    if (free.length === 0) continue;
    const fresh = free.filter((i) => !islandsUsed.has(i.index));
    const island = rng.pick(fresh.length > 0 ? fresh : free);
    taken.add(`${island.index}:${rule.site}`);
    islandsUsed.add(island.index);
    placed.push({ escape: rule.id, kind: rule.kind, island: island.index, slot: rule.site });
  }
  // Content order, so lists and ids are stable however the seed shuffled them.
  return placed.sort((a, b) => rules.findIndex((r) => r.id === a.escape) - rules.findIndex((r) => r.id === b.escape));
}

/** Lays out one placed escape on its island. */
export function siteLayout(placement: EscapePlacement, terrain: Terrain): SiteLayout {
  const slot = slotOf(terrain, placement.slot);
  if (!slot) throw new Error(`island has no ${placement.slot} slot for "${placement.escape}"`);
  const base = { escape: placement.escape, kind: placement.kind, island: placement.island, slot: placement.slot, padRadius: slot.radius };
  switch (placement.kind) {
    case 'rocket_pad':
      return { ...summitStationLayout(terrain, slot), ...base };
    case 'radio_mast':
      return { ...radioMastLayout(terrain, slot), ...base };
    case 'silo':
      return { ...siloLayout(terrain, slot), ...base };
    case 'balloon':
      return { ...canopyBalloonLayout(terrain, slot), ...base };
    case 'pod': {
      const lagoon = terrain.sites.lagoon;
      if (!lagoon || placement.slot !== 'lagoon') throw new Error(`"${placement.escape}" needs a lagoon slot`);
      // The wreck takes a patch of the lagoon, not the whole basin.
      return { ...sunkenPodLayout(terrain, lagoon), ...base, padRadius: 9 };
    }
  }
}
