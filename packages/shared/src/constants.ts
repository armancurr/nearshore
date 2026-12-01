/** Game-wide constants shared by client, server and sim. */

export const MAX_PLAYERS_PER_MATCH = 8;
export const ISLAND_COUNT = 8;

/** Authoritative simulation rate (§7.4). */
export const SIM_TICK_HZ = 20;
export const SIM_TICK_MS = 1000 / SIM_TICK_HZ;

/** Match length (§3.2). */
export const MATCH_DURATION_MS = 30 * 60 * 1000;
