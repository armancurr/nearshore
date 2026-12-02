import { ContentBundle } from './schema.ts';
import { items } from './defs/items.ts';
import { vegetationSets } from './defs/vegetation.ts';
import { escapes } from './defs/escapes.ts';
import { lootTables } from './defs/loot.ts';
import { hashContent } from './hash.ts';

/** The validated content bundle. Throws at import time if any definition is invalid. */
export const content: ContentBundle = ContentBundle.parse({ items, vegetationSets, escapes, lootTables });

export const contentHash: string = hashContent(content);
