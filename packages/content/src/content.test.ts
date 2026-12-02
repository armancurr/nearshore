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

describe('escapes', () => {
  const station = content.escapes.find((e) => e.id === 'summit_space_station')!;

  it('has the Summit Space Station on the summit slot', () => {
    expect(station.site).toBe('summit');
    expect(station.faults.length).toBeGreaterThanOrEqual(station.faultCount[1]);
  });

  it('rejects faults that need unknown items, and oversized fault counts', () => {
    const fault = station.faults[0]!;
    const bad = (escape: unknown) => ContentBundle.parse({ items: content.items, vegetationSets: [], escapes: [escape] });
    expect(() => bad({ ...station, faults: [{ ...fault, repair: { ...fault.repair, tool: 'sonic_screwdriver' } }], faultCount: [1, 1] })).toThrow(/unknown item/);
    expect(() => bad({ ...station, faultCount: [3, 99] })).toThrow(/fault pool/);
    expect(() => bad({ ...station, faults: [fault, fault], faultCount: [1, 2] })).toThrow(/duplicate/);
  });
});
