/** Game-wide constants shared by client, server and sim. */

export const MAX_PLAYERS_PER_MATCH = 8;
export const ISLAND_COUNT = 8;

/** Authoritative simulation rate (§7.4). */
export const SIM_TICK_HZ = 20;
export const SIM_TICK_MS = 1000 / SIM_TICK_HZ;

/** Match length (§3.2). */
export const MATCH_DURATION_MS = 30 * 60 * 1000;

/** Inventory slots per player (§5.4). Big items (fuel can, gas canister) take two. */
export const INVENTORY_SLOTS = 5;
