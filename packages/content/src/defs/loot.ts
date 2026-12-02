import type { z } from 'zod';
import type { LootTableDef } from '../schema.ts';

/**
 * Loot tables (§Phase 8), by the kind of spot: a place's surfaces (tables,
 * shelves, bunks, a cave floor) and its crates. What this match's escapes need is placed
 * first regardless (sim `guaranteedLoot`); these fill the rest.
 */
export const lootTables: z.input<typeof LootTableDef>[] = [
  {
    id: 'ranger_hut',
    chance: 0.55,
    rolls: [1, 1],
    entries: [
      { item: 'flashlight', weight: 3 },
      { item: 'battery', weight: 3 },
      { item: 'wires', weight: 2 },
      { item: 'wrench', weight: 1 },
      { item: 'crowbar', weight: 1 },
      { item: 'fuel_can', weight: 1 },
    ],
  },
  {
    id: 'outpost',
    chance: 0.65,
    rolls: [1, 1],
    entries: [
      { item: 'circuit_board', weight: 3 },
      { item: 'wires', weight: 3 },
      { item: 'battery', weight: 3 },
      { item: 'gas_canister', weight: 1 },
      { item: 'wrench', weight: 1 },
    ],
  },
  {
    id: 'bunker',
    chance: 0.6,
    rolls: [1, 1],
    entries: [
      { item: 'fuel_can', weight: 3 },
      { item: 'battery', weight: 2 },
      { item: 'crowbar', weight: 2 },
      { item: 'flashlight', weight: 1 },
      { item: 'gas_canister', weight: 1 },
    ],
  },
  {
    // Someone sheltered here: a camp's leftovers.
    id: 'rock_shelter',
    chance: 0.7,
    rolls: [1, 1],
    entries: [
      { item: 'flashlight', weight: 3 },
      { item: 'battery', weight: 2 },
      { item: 'fuel_can', weight: 2 },
      { item: 'gas_canister', weight: 1 },
      { item: 'crowbar', weight: 1 },
    ],
  },
  {
    id: 'crate',
    chance: 1,
    rolls: [1, 2],
    entries: [
      { item: 'wires', weight: 3 },
      { item: 'battery', weight: 2 },
      { item: 'fuel_can', weight: 2 },
      { item: 'flashlight', weight: 1 },
      { item: 'wrench', weight: 1 },
    ],
  },
  {
    id: 'military_crate',
    chance: 1,
    rolls: [2, 3],
    entries: [
      { item: 'circuit_board', weight: 3 },
      { item: 'gas_canister', weight: 2 },
      { item: 'fuel_can', weight: 2 },
      { item: 'battery', weight: 2 },
      { item: 'crowbar', weight: 1 },
    ],
  },
];
