import { describe, expect, it } from 'vitest';
import { ContentBundle, content, contentHash, hashContent, stableStringify } from './index.ts';

describe('content bundle', () => {
  it('validates', () => {
    expect(() => ContentBundle.parse(content)).not.toThrow();
  });

  it('rejects duplicate ids', () => {
    const item = { id: 'dup', name: 'Dup', category: 'tool', model: 'm' } as const;
    expect(() => ContentBundle.parse({ items: [item, item], vegetationSets: [] })).toThrow(/duplicate/);
  });

  it('rejects non-snake_case ids', () => {
    expect(() =>
      ContentBundle.parse({
        items: [{ id: 'Bad-Id', name: 'x', category: 'tool', model: 'm' }],
        vegetationSets: [],
      }),
    ).toThrow();
  });
});

describe('vegetation', () => {
  const set = content.vegetationSets[0]!;
  const layer = set.layers[0]!;

  it('has a jungle set with tree layers', () => {
    expect(set.id).toBe('jungle');
    expect(set.layers.some((l) => l.category === 'tree')).toBe(true);
  });

  it('rejects inverted ranges and duplicate layer ids', () => {
    const bad = (layers: unknown[]) =>
      ContentBundle.parse({ items: [], vegetationSets: [{ id: 'x', name: 'X', layers }] });
    expect(() => bad([{ ...layer, height: [10, 2] }])).toThrow();
    expect(() => bad([{ ...layer, scale: [0, 1] }])).toThrow();
    expect(() => bad([layer, layer])).toThrow(/duplicate/);
  });
});

describe('content hash', () => {
  it('ignores key order', () => {
    expect(stableStringify({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(
      stableStringify({ a: [2, { c: 4, d: 3 }], b: 1 }),
    );
  });

  it('is stable and changes with content', () => {
    expect(contentHash).toMatch(/^[0-9a-f]{14}$/);
    expect(hashContent(content)).toBe(contentHash);
    expect(hashContent({ ...content, items: [] })).not.toBe(contentHash);
  });
});
