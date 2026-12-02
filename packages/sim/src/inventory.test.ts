import { describe, expect, it } from 'vitest';
import { addItem, compact, countItem, createInventory, entryAt, findFreeSlot, removeAt, removeItems, usedSlots, type Inventory } from './inventory.ts';

const item = (uid: number, size = 1) => ({ uid, item: `item_${uid}`, size });

function fill(...sizes: number[]): Inventory {
  let inv = createInventory(6);
  sizes.forEach((size, i) => {
    inv = addItem(inv, item(i + 1, size))!;
  });
  return inv;
}

describe('inventory', () => {
  it('fills slots left to right; big items take adjacent slots', () => {
    const inv = fill(1, 2, 1);
    expect(inv.entries.map((e) => e.slot)).toEqual([0, 1, 3]);
    expect(entryAt(inv, 2)?.uid).toBe(2);
    expect(usedSlots(inv)).toBe(4);
  });

  it('prefers the requested slot when its run is free', () => {
    const inv = addItem(createInventory(6), item(1, 2), 3)!;
    expect(inv.entries[0]!.slot).toBe(3);
    // Run would overflow the bar: falls back to the first free run.
    expect(addItem(inv, item(2, 2), 5)!.entries.find((e) => e.uid === 2)!.slot).toBe(0);
  });

  it('refuses items when full and does not mutate', () => {
    const inv = fill(2, 2, 1);
    expect(addItem(inv, item(9, 2))).toBeNull();
    expect(addItem(inv, item(9, 1))).not.toBeNull();
    expect(usedSlots(inv)).toBe(5);
  });

  it('packs scattered free slots to fit a big item', () => {
    // [1][ ][3][ ][5][6]: two free slots, but not adjacent.
    let inv = fill(1, 1, 1, 1, 1, 1);
    inv = removeAt(inv, 1)!.inventory;
    inv = removeAt(inv, 3)!.inventory;
    expect(findFreeSlot(inv, 2)).toBe(-1);
    const added = addItem(inv, item(7, 2))!;
    expect(added.entries.map((e) => [e.uid, e.slot])).toEqual([
      [1, 0],
      [3, 1],
      [5, 2],
      [6, 3],
      [7, 4],
    ]);
  });

  it('removes whichever item covers the slot', () => {
    const inv = fill(2, 1);
    const removed = removeAt(inv, 1)!;
    expect(removed.entry.uid).toBe(1);
    expect(removed.inventory.entries.map((e) => e.uid)).toEqual([2]);
    expect(removeAt(removed.inventory, 0)).toBeNull();
  });

  it('rejects the same item twice', () => {
    expect(() => addItem(fill(1), item(1))).toThrow();
  });

  it('compacts in order', () => {
    const inv = addItem(createInventory(6), item(1), 4)!;
    expect(compact(inv).entries[0]!.slot).toBe(0);
  });
});

describe('removeItems', () => {
  it('removes the counts asked for, or nothing if short', () => {
    let inv = createInventory(6);
    inv = addItem(inv, { uid: 1, item: 'wires', size: 1 })!;
    inv = addItem(inv, { uid: 2, item: 'battery', size: 1 })!;
    inv = addItem(inv, { uid: 3, item: 'wires', size: 1 })!;
    expect(countItem(inv, 'wires')).toBe(2);
    const out = removeItems(inv, [{ item: 'wires', count: 2 }]);
    expect(out?.entries.map((e) => e.uid)).toEqual([2]);
    expect(removeItems(inv, [{ item: 'battery', count: 2 }])).toBeNull();
  });
});
