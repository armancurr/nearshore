import { describe, expect, it } from 'vitest';
import { generateArchipelago } from './archipelago.ts';
import { planEscapes, siteLayout, type EscapeSiteRule } from './escape-sites.ts';

const RULES: EscapeSiteRule[] = [
  { id: 'summit_space_station', site: 'summit', kind: 'rocket_pad' },
  { id: 'radio_mast', site: 'summit', kind: 'radio_mast' },
  { id: 'cliffside_silo', site: 'cliff', kind: 'silo' },
  { id: 'sunken_pod', site: 'lagoon', kind: 'pod' },
  { id: 'canopy_balloon', site: 'canopy', kind: 'balloon' },
];

describe('escape placement', () => {
  const archipelago = generateArchipelago(5);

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
});
