import { describe, expect, it } from 'vitest';
import { ContentBundle, content, contentHash, hashContent, stableStringify } from './index.ts';

describe('content bundle', () => {
  it('validates', () => {
    expect(() => ContentBundle.parse(content)).not.toThrow();
  });

  it('rejects duplicate ids', () => {
    const item = { id: 'dup', name: 'Dup', category: 'tool' } as const;
    expect(() => ContentBundle.parse({ items: [item, item] })).toThrow(/duplicate/);
  });

  it('rejects non-snake_case ids', () => {
    expect(() =>
      ContentBundle.parse({ items: [{ id: 'Bad-Id', name: 'x', category: 'tool' }] }),
    ).toThrow();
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
