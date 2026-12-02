import type { z } from 'zod';
import type { EscapeDef } from '../schema.ts';

/**
 * Escapes (§4). Each match breaks `faultCount` faults from the pool at random;
 * players inspect the site to see which (§5.1). Pools grow toward ~20 (Phase 6).
 */
export const escapes: z.input<typeof EscapeDef>[] = [
  {
    id: 'summit_space_station',
    name: 'Summit Space Station',
    description: 'A one-seat ascent rocket on the highest peak, left fueled and half-ready when the colony fled.',
    site: 'summit',
    kind: 'rocket_pad',
    where: 'on the summit',
    inspectHint: 'inspect the console in the control hut',
    faultCount: [3, 5],
    faults: [
      {
        id: 'backup_power',
        name: 'Backup power',
        symptom: 'Backup power cell reads 0 V. Nothing on the pad will arm without it.',
        at: 'Control hut, power rack',
        spot: 'power_rack',
        repair: { parts: [{ item: 'battery' }], tool: 'wrench', seconds: 8 },
      },
      {
        id: 'guidance_harness',
        name: 'Guidance harness',
        symptom: 'Guidance harness chewed through. Something has been nesting in the cable tray.',
        at: 'Service tower, cable tray',
        spot: 'cable_tray',
        repair: { parts: [{ item: 'wires' }], seconds: 7 },
      },
      {
        id: 'flight_computer',
        name: 'Flight computer',
        symptom: 'Flight computer won’t boot. One control board is scorched black.',
        at: 'Control hut, console',
        spot: 'console',
        repair: { parts: [{ item: 'circuit_board' }], tool: 'wrench', seconds: 10 },
      },
      {
        id: 'ascent_fuel',
        name: 'Ascent fuel',
        symptom: 'Ascent tank gauge sits on empty. The ground tanks were drained in the evacuation.',
        at: 'Rocket, fuel port',
        spot: 'fuel_port',
        repair: { parts: [{ item: 'fuel_can' }], seconds: 12 },
      },
      {
        id: 'cabin_pressure',
        name: 'Cabin pressure',
        symptom: 'Cabin pressurization bottle is empty. No air, no launch.',
        at: 'Rocket, pressure valve',
        spot: 'pressure_valve',
        repair: { parts: [{ item: 'gas_canister' }], tool: 'wrench', seconds: 10 },
      },
      {
        id: 'crew_lift',
        name: 'Crew lift',
        symptom: 'The crew lift gate is rusted shut. It needs leverage, not finesse.',
        at: 'Service tower, lift gate',
        spot: 'lift_gate',
        repair: { tool: 'crowbar', seconds: 5 },
      },
      {
        id: 'igniter',
        name: 'Igniter',
        symptom: 'Igniter test gives no spark. The leads are green with corrosion.',
        at: 'Rocket, engine bay',
        spot: 'engine_bay',
        repair: { parts: [{ item: 'wires' }, { item: 'battery' }], seconds: 9 },
      },
      {
        id: 'umbilical_clamp',
        name: 'Umbilical clamp',
        symptom: 'Umbilical clamp is seized. The rocket can’t separate from the tower.',
        at: 'Service tower, umbilical winch',
        spot: 'umbilical_winch',
        repair: { tool: 'wrench', seconds: 6 },
      },
    ],
    launch: { spot: 'lift_gate', prompt: 'Ride the lift and board the rocket', countdownSeconds: 10 },
  },
];
