import type { z } from 'zod';
import type { ItemDef } from '../schema.ts';

/**
 * Items (§5.4). Models are Poly Haven scans packed into `props.glb`
 * (`tools/assets/build-props.ts`), or procedural props (`proc_*`) built by the
 * client where no CC0 model fits.
 */
export const items: z.input<typeof ItemDef>[] = [
  {
    id: 'fuel_can',
    name: 'Fuel Can',
    category: 'resource',
    slots: 2,
    description: 'Twenty liters. Boats and generators drink it.',
    model: 'metal_jerrycan',
    held: { offset: [0.06, -0.2, 0.05], rotation: [0, 90, 0] },
  },
  {
    id: 'gas_canister',
    name: 'Gas Canister',
    category: 'resource',
    slots: 2,
    description: 'Pressurized lifting gas. Handle gently.',
    model: 'propane_tank',
    held: { offset: [0.06, -0.26, 0.05] },
  },
  {
    id: 'wires',
    name: 'Wires',
    category: 'resource',
    description: 'A spool of insulated copper wire.',
    model: 'proc_wire_spool',
  },
  {
    id: 'battery',
    name: 'Battery',
    category: 'resource',
    description: '12 V. Still holds a charge, probably.',
    model: 'proc_battery',
  },
  {
    id: 'circuit_board',
    name: 'Circuit Board',
    category: 'resource',
    description: 'A control board pulled from something important.',
    model: 'circuit_board',
    held: { offset: [0, -0.04, 0], rotation: [70, 0, 0] },
  },
  {
    id: 'crowbar',
    name: 'Crowbar',
    category: 'tool',
    description: 'Opens crates. Also opens heads.',
    model: 'crowbar_01',
    held: { rotation: [0, 90, 75] },
    tags: ['weapon_both', 'repair_tool'],
  },
  {
    id: 'wrench',
    name: 'Wrench',
    category: 'tool',
    description: 'Adjustable. Fits most bolts on the island.',
    model: 'adjustable_wrench',
    held: { rotation: [-60, 0, 0] },
    tags: ['repair_tool'],
  },
  {
    id: 'flashlight',
    name: 'Flashlight',
    category: 'utility',
    description: 'Lights the way. Also lights you up for everyone else.',
    model: 'vintage_flashlight',
  },
];
