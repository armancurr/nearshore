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

export const ItemDef = z.object({
  id: ContentId,
  name: z.string().min(1),
  category: ItemCategory,
  /** Inventory slots this item takes up. */
  slots: z.number().int().min(1).default(1),
  tags: z.array(z.string()).default([]),
});
export type ItemDef = z.infer<typeof ItemDef>;

export const ContentBundle = z
  .object({
    items: z.array(ItemDef),
  })
  .superRefine((bundle, ctx) => {
    const seen = new Set<string>();
    for (const [i, item] of bundle.items.entries()) {
      if (seen.has(item.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `duplicate item id "${item.id}"`,
          path: ['items', i, 'id'],
        });
      }
      seen.add(item.id);
    }
  });
export type ContentBundle = z.infer<typeof ContentBundle>;
