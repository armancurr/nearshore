import { z } from 'zod';

/**
 * Content schemas (§5.6). Everything that will grow (escapes, faults,
 * wildlife, weapons, items, loot tables, placement rules) is a typed,
 * schema-validated definition. These are deliberately minimal for Phase 0
 * and get fleshed out phase by phase.
 */

export const ContentId = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'ids are snake_case, e.g. "gas_canister"');

export const ItemCategory = z.enum(['resource', 'tool', 'weapon', 'utility', 'guide']);

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

export const ItemDef = z.object({
  id: ContentId,
  name: z.string().min(1),
  category: ItemCategory,
  /** Inventory slots this item takes up (§5.4: big items take two). */
  slots: z.number().int().min(1).max(3).default(1),
  /** One line shown when the item is held or aimed at. */
  description: z.string().default(''),
  /**
   * Model node in the props pack (`tools/assets/build-props.ts`) or a
   * procedural prop built by the client. Modeled at real size, resting on y = 0.
   */
  model: z.string().min(1),
  /** How the item sits in the player's hand (first-person view). */
  held: z
    .object({
      /** Offset from the default hand position, in meters (x right, y up, z back). */
      offset: Vec3.default([0, 0, 0]),
      /** Rotation in degrees (XYZ) applied to the resting model. */
      rotation: Vec3.default([0, 0, 0]),
    })
    .default({ offset: [0, 0, 0], rotation: [0, 0, 0] }),
  tags: z.array(z.string()).default([]),
});
export type ItemDef = z.infer<typeof ItemDef>;

/**
 * Vegetation (§3, §3.1). A set is the flora of one island type; layers are
 * scattered deterministically from the match seed by `@nearshore/sim`.
 * `category` picks the shared rendering treatment (draw distance, shadows,
 * wind), so islands differ in species, not in look.
 */
export const VegetationCategory = z.enum(['tree', 'rock', 'bush', 'ground', 'grass']);
export type VegetationCategory = z.infer<typeof VegetationCategory>;

const Range = z
  .tuple([z.number(), z.number()])
  .refine(([min, max]) => min <= max, 'range must be [min, max]');

export const VegetationLayerDef = z.object({
  id: ContentId,
  category: VegetationCategory,
  /** Model names in the nature pack (GLB node names, e.g. "CommonTree_1"). */
  models: z.array(z.string().min(1)).min(1),
  /** Relative pick weight per model (same length as `models`); equal if omitted. */
  weights: z.array(z.number().positive()).optional(),
  /** Instances per 100 m² where the rules allow it. */
  density: z.number().positive().max(200),
  /** Allowed terrain height range, in meters above sea level. */
  height: Range,
  maxSlopeDeg: z.number().min(0).max(90),
  habitat: z.enum(['forest', 'open', 'any']).default('any'),
  scale: Range.refine(([min]) => min > 0, 'scale must be positive'),
  /** How far to sink the model into the ground, in meters. */
  sink: z.number().min(0).default(0.1),
  /** Extra sink as a fraction of the instance scale, so big rocks don't float on slopes. */
  sinkScale: z.number().min(0).max(1).default(0),
  /** Keep instances this far from trail centerlines, in meters (0 = may grow on trails). */
  trailClearance: z.number().min(0).max(12).default(2.5),
  /** 0 = spread evenly, 1 = grow in drifts and groves with bare gaps between. */
  clumping: z.number().min(0).max(1).default(0),
  /** Typical size of a drift or grove, in meters. */
  patchScale: z.number().positive().default(20),
  /** Solid trunk/body players collide with; scaled with the instance. Omit to walk through. */
  collider: z.object({ radius: z.number().positive(), height: z.number().positive() }).optional(),
}).refine((l) => !l.weights || l.weights.length === l.models.length, {
  message: 'weights must have one entry per model',
  path: ['weights'],
});
export type VegetationLayerDef = z.infer<typeof VegetationLayerDef>;

export const VegetationSetDef = z.object({
  id: ContentId,
  name: z.string().min(1),
  layers: z.array(VegetationLayerDef).min(1),
});
export type VegetationSetDef = z.infer<typeof VegetationSetDef>;

/**
 * Escapes (§4, §5.1). An escape lives in a site slot, has a pool of possible
 * faults, and each match breaks a few of them at random. New escape = new
 * definition here, not engine code.
 */
export const SiteSlot = z.enum(['summit', 'cliff', 'lagoon', 'canopy']);
export type SiteSlot = z.infer<typeof SiteSlot>;

/** The site builder (layout in `@nearshore/sim`, look in the client) an escape uses. */
export const SiteKind = z.enum(['rocket_pad', 'radio_mast', 'silo', 'pod', 'balloon']);
export type SiteKind = z.infer<typeof SiteKind>;

export const PartNeed = z.object({
  item: ContentId,
  count: z.number().int().min(1).default(1),
});

export const FaultDef = z.object({
  id: ContentId,
  /** Short label, e.g. "Backup power". */
  name: z.string().min(1),
  /** What inspecting shows: the symptom, in the station's voice. */
  symptom: z.string().min(1),
  /** Where on the site the fault is, e.g. "Rocket, engine bay". */
  at: z.string().min(1),
  /** The site's repair point for this fault (the site layout places it), e.g. "engine_bay". */
  spot: ContentId,
  /** The fix: parts used up, the tool it takes, and how long it takes. */
  repair: z.object({
    parts: z.array(PartNeed).default([]),
    tool: ContentId.optional(),
    seconds: z.number().positive().max(120),
  }),
});
export type FaultDef = z.infer<typeof FaultDef>;

export const EscapeDef = z
  .object({
    id: ContentId,
    name: z.string().min(1),
    description: z.string().default(''),
    site: SiteSlot,
    kind: SiteKind,
    /** Where it is, for the HUD when you're far away, e.g. "on the summit". */
    where: z.string().min(1),
    /** What to do on arrival, e.g. "inspect the console in the control hut". */
    inspectHint: z.string().min(1),
    /** How many faults are broken each match, [min, max]. */
    faultCount: Range.refine(([min]) => Number.isInteger(min) && min >= 1, 'faultCount must be whole and ≥ 1'),
    faults: z.array(FaultDef).min(1),
    /** The launch, once every fault is fixed. */
    launch: z
      .object({
        /** Site spot where the player boards and starts the launch. */
        spot: ContentId,
        /** Prompt at that spot, e.g. "Board the rocket". */
        prompt: z.string().min(1),
        /** Countdown from boarding to liftoff (the escape happens at zero). */
        countdownSeconds: z.number().positive().max(300),
        /**
         * `board`: the player goes aboard at once and watches the countdown.
         * `hold`: the player keeps playing and must stay within `holdRadius`
         * of the launch spot until pickup; leaving it aborts the countdown.
         */
        mode: z.enum(['board', 'hold']).default('board'),
        holdRadius: z.number().positive().default(20),
        /** Lightning stands the countdown still (drones and balloons need clear air). */
        weatherHold: z.boolean().default(false),
      }),
  })
  .refine((e) => e.faultCount[1] <= e.faults.length, {
    message: 'faultCount max is larger than the fault pool',
    path: ['faultCount'],
  });
export type EscapeDef = z.infer<typeof EscapeDef>;

/**
 * A loot table (§Phase 8): what a kind of loot spot can hold. Surfaces (a
 * table, a shelf) hold one item at `chance`; crates hold `rolls` items.
 */
export const LootTableDef = z.object({
  id: ContentId,
  chance: z.number().min(0).max(1),
  rolls: Range.refine(([min]) => Number.isInteger(min) && min >= 0, 'rolls must be whole'),
  entries: z.array(z.object({ item: ContentId, weight: z.number().positive() })).min(1),
});
export type LootTableDef = z.infer<typeof LootTableDef>;

function checkUniqueIds(
  ctx: z.RefinementCtx,
  list: readonly { id: string }[],
  path: (string | number)[],
  what: string,
): void {
  const seen = new Set<string>();
  for (const [i, entry] of list.entries()) {
    if (seen.has(entry.id)) {
      ctx.addIssue({ code: 'custom', message: `duplicate ${what} id "${entry.id}"`, path: [...path, i, 'id'] });
    }
    seen.add(entry.id);
  }
}

export const ContentBundle = z
  .object({
    items: z.array(ItemDef),
    vegetationSets: z.array(VegetationSetDef),
    escapes: z.array(EscapeDef).default([]),
    lootTables: z.array(LootTableDef).default([]),
  })
  .superRefine((bundle, ctx) => {
    checkUniqueIds(ctx, bundle.items, ['items'], 'item');
    checkUniqueIds(ctx, bundle.escapes, ['escapes'], 'escape');
    const itemIds = new Set(bundle.items.map((i) => i.id));
    for (const [e, escape] of bundle.escapes.entries()) {
      checkUniqueIds(ctx, escape.faults, ['escapes', e, 'faults'], 'fault');
      for (const [f, fault] of escape.faults.entries()) {
        const refs = [...fault.repair.parts.map((p) => p.item), ...(fault.repair.tool ? [fault.repair.tool] : [])];
        for (const ref of refs) {
          if (!itemIds.has(ref)) {
            ctx.addIssue({ code: 'custom', message: `unknown item "${ref}"`, path: ['escapes', e, 'faults', f, 'repair'] });
          }
        }
      }
    }
    checkUniqueIds(ctx, bundle.lootTables, ['lootTables'], 'loot table');
    for (const [t, table] of bundle.lootTables.entries()) {
      for (const [e, entry] of table.entries.entries()) {
        if (!itemIds.has(entry.item)) {
          ctx.addIssue({ code: 'custom', message: `unknown item "${entry.item}"`, path: ['lootTables', t, 'entries', e, 'item'] });
        }
      }
    }
    checkUniqueIds(ctx, bundle.vegetationSets, ['vegetationSets'], 'vegetation set');
    for (const [i, set] of bundle.vegetationSets.entries()) {
      checkUniqueIds(ctx, set.layers, ['vegetationSets', i, 'layers'], 'vegetation layer');
    }
  });
export type ContentBundle = z.infer<typeof ContentBundle>;
