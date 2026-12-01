import { ContentBundle } from './schema.ts';
import { items } from './defs/items.ts';
import { hashContent } from './hash.ts';

/** The validated content bundle. Throws at import time if any definition is invalid. */
export const content: ContentBundle = ContentBundle.parse({ items });

export const contentHash: string = hashContent(content);
