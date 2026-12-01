import type { z } from 'zod';
import type { ItemDef } from '../schema.ts';

/** Starter items (§5.4). Placeholder set; grows in Phase 2. */
export const items: z.input<typeof ItemDef>[] = [
  { id: 'fuel_can', name: 'Fuel Can', category: 'resource', slots: 2 },
  { id: 'wires', name: 'Wires', category: 'resource' },
  { id: 'battery', name: 'Battery', category: 'resource' },
  { id: 'gas_canister', name: 'Gas Canister', category: 'resource', slots: 2 },
  { id: 'crowbar', name: 'Crowbar', category: 'tool', tags: ['weapon_both', 'repair_tool'] },
  { id: 'flashlight', name: 'Flashlight', category: 'utility' },
];
