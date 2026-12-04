/**
 * What the world builds right now. Stripped back on 2026-12-02 while the
 * world is made faster and better looking: switched-off things aren't
 * deleted, flip a flag to bring them back. The client and the server both
 * read this; `createMatchWorld` defaults to everything on (tests rely on it).
 */
export interface WorldFeatures {
  /** Escape sites and their launches (`?escapes=…` still forces some on for play-tests). */
  readonly escapes: boolean;
  /** The Nearshore rescue ship crossing the sky (client only). */
  readonly nearshore: boolean;
  /** Huts, outposts and bunkers, with the crates and loot inside. */
  readonly buildings: boolean;
  /** Rock shelters (the caves under a slab of rock). */
  readonly rockShelters: boolean;
  /** The old motorboat at each pier (client only for now). */
  readonly motorboats: boolean;
  /** The jet ski at each pier (client only for now). */
  readonly jetSkis: boolean;
  /** The dirt bike by each island's trailhead. */
  readonly bikes: boolean;
  /** Saddled horses beside the paths, to ride. */
  readonly horses: boolean;
}

export const ALL_FEATURES: WorldFeatures = {
  escapes: true,
  nearshore: true,
  buildings: true,
  rockShelters: true,
  motorboats: true,
  jetSkis: true,
  bikes: true,
  horses: true,
};

/** This build's world. */
export const WORLD_FEATURES: WorldFeatures = {
  escapes: false,
  nearshore: false,
  buildings: false,
  rockShelters: false,
  motorboats: true,
  jetSkis: true,
  bikes: false,
  horses: true,
};
