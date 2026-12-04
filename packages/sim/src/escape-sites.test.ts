import { describe, expect, it } from 'vitest';
import { generateArchipelago, ISLANDS, PARKED_ISLANDS } from './archipelago.ts';

/** Every island, parked ones too: these features need more than one island. */
const EVERY_ISLAND = [...ISLANDS, ...PARKED_ISLANDS];
import { canopyStairs, CANOPY_BALLOON, SUNKEN_POD } from './escape-layouts.ts';
import { planEscapes, siteLayout, type EscapeSiteRule, type SiteKind } from './escape-sites.ts';
import { SEA_LEVEL } from './terrain.ts';

const RULES: EscapeSiteRule[] = [
  { id: 'summit_space_station', site: 'summit', kind: 'rocket_pad' },
  { id: 'radio_mast', site: 'summit', kind: 'radio_mast' },
  { id: 'cliffside_silo', site: 'cliff', kind: 'silo' },
  { id: 'sunken_pod', site: 'lagoon', kind: 'pod' },
  { id: 'canopy_balloon', site: 'canopy', kind: 'balloon' },
];

describe('escape placement', () => {
  const archipelago = generateArchipelago(5, EVERY_ISLAND);

  it('places a seeded subset, each in a free slot of its kind', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const placed = planEscapes(archipelago, RULES, seed, 3);
      expect(placed).toHaveLength(3);
      expect(placed).toEqual(planEscapes(archipelago, RULES, seed, 3));
      const slots = placed.map((p) => `${p.island}:${p.slot}`);
      expect(new Set(slots).size).toBe(3);
      for (const p of placed) expect(archipelago.islands[p.island]!.terrain.sites[p.slot]).toBeDefined();
    }
  });

  it('varies which escapes a match gets', () => {
    const sets = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) sets.add(planEscapes(archipelago, RULES, seed, 3).map((p) => p.escape).join(','));
    expect(sets.size).toBeGreaterThan(4);
  });

  it('spreads escapes over different islands when it can', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const placed = planEscapes(archipelago, RULES, seed, 3);
      const islands = new Set(placed.map((p) => p.island));
      // Glasswater has both the lagoon and the canopy; anything else is one per island.
      expect(islands.size).toBeGreaterThanOrEqual(placed.length - 1);
    }
  });

  it('lays out every placed site on its slot', () => {
    for (const p of planEscapes(archipelago, RULES, 3, 5)) {
      const layout = siteLayout(p, archipelago.islands[p.island]!.terrain);
      const slot = archipelago.islands[p.island]!.terrain.sites[p.slot]!;
      expect(Math.hypot(layout.center.x - slot.x, layout.center.z - slot.z)).toBeLessThan(slot.radius);
      expect(layout.spots.length).toBeGreaterThan(0);
    }
  });

  /** Spots each kind's content uses (faults and launch). */
  const SPOTS: Record<SiteKind, string[]> = {
    rocket_pad: ['console', 'power_rack', 'cable_tray', 'fuel_port', 'pressure_valve', 'lift_gate', 'engine_bay', 'umbilical_winch'],
    radio_mast: ['console', 'power_rack', 'transmitter', 'generator', 'feed_line', 'mast_junction', 'guy_tensioner', 'beacon'],
    silo: ['console', 'power_rack', 'generator', 'door_hydraulics', 'silo_vent', 'crew_hatch', 'fuel_line'],
    pod: ['console', 'power_rack', 'bilge_pump', 'hatch', 'ballast_valve', 'thruster', 'oxygen'],
    balloon: ['console', 'power_rack', 'gas_rack', 'burner', 'envelope', 'tether_winch', 'basket'],
  };

  it('lays out every kind on every island slot that fits it, with its spots', () => {
    for (const seed of [1, 2, 3, 5, 42]) {
      const arch = generateArchipelago(seed, EVERY_ISLAND);
      for (const island of arch.islands) {
        for (const rule of RULES) {
          if (!island.terrain.sites[rule.site]) continue;
          const layout = siteLayout({ escape: rule.id, kind: rule.kind, island: island.index, slot: rule.site }, island.terrain);
          const ids = layout.spots.map((s) => s.id);
          expect(new Set(ids).size).toBe(ids.length);
          for (const spot of SPOTS[rule.kind]) expect(ids, `${rule.kind} on seed ${seed}`).toContain(spot);
        }
      }
    }
  }, 30_000);

  it('runs the wreck boardwalk to dry land and keeps the lab stair on the clearing', () => {
    for (const seed of [1, 2, 3, 5, 42]) {
      for (const island of generateArchipelago(seed, EVERY_ISLAND).islands) {
        const { terrain } = island;
        if (terrain.sites.lagoon) {
          const layout = siteLayout({ escape: 'sunken_pod', kind: 'pod', island: island.index, slot: 'lagoon' }, terrain);
          const length = layout.walkwayLength!;
          expect(length).toBeLessThan(60);
          const end = layout.toWorld({ x: SUNKEN_POD.walkway.x, y: 0, z: SUNKEN_POD.hull.length / 2 + length });
          expect(terrain.heightAt(end.x, end.z)).toBeGreaterThan(SEA_LEVEL);
          // The hull sits in water deep enough to hide its keel.
          expect(terrain.heightAt(layout.center.x, layout.center.z)).toBeLessThan(SEA_LEVEL - 1.5);
        }
        if (terrain.sites.canopy) {
          const layout = siteLayout({ escape: 'canopy_balloon', kind: 'balloon', island: island.index, slot: 'canopy' }, terrain);
          const foot = canopyStairs()[0]!;
          const p = layout.toWorld({ x: CANOPY_BALLOON.stairs.x, y: 0, z: foot.z });
          expect(Math.abs(terrain.heightAt(p.x, p.z) - layout.center.y)).toBeLessThan(0.4);
        }
      }
    }
  }, 30_000);
});
