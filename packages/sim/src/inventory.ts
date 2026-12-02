/**
 * Slot-based inventory (§5.4). A fixed row of slots; an item takes `size`
 * adjacent slots (the fuel can takes two), so carrying means choosing.
 *
 * Pure and immutable: every operation returns a new inventory, so the server
 * can run the same rules authoritatively in Phase 4.
 */

export interface InventoryEntry {
  /** World-unique instance id of the item (it keeps it when dropped and picked up again). */
  readonly uid: number;
  /** Content item id, e.g. "fuel_can". */
  readonly item: string;
  /** Slots it takes up. */
  readonly size: number;
  /** First slot it occupies. */
  readonly slot: number;
}

export interface Inventory {
  readonly capacity: number;
  /** Sorted by slot. */
  readonly entries: readonly InventoryEntry[];
}

export type NewEntry = Omit<InventoryEntry, 'slot'>;

export function createInventory(capacity: number): Inventory {
  return { capacity, entries: [] };
}

/** The entry occupying `slot`, if any. */
export function entryAt(inv: Inventory, slot: number): InventoryEntry | undefined {
  return inv.entries.find((e) => slot >= e.slot && slot < e.slot + e.size);
}

export function usedSlots(inv: Inventory): number {
  return inv.entries.reduce((n, e) => n + e.size, 0);
}

export function hasRoomFor(inv: Inventory, size: number): boolean {
  return size >= 1 && usedSlots(inv) + size <= inv.capacity;
}

function runIsFree(inv: Inventory, start: number, size: number): boolean {
  if (start < 0 || start + size > inv.capacity) return false;
  for (let s = start; s < start + size; s++) if (entryAt(inv, s)) return false;
  return true;
}

/** First slot of a free run of `size` slots, trying `preferred` first; -1 if none. */
export function findFreeSlot(inv: Inventory, size: number, preferred = -1): number {
  if (preferred >= 0 && runIsFree(inv, preferred, size)) return preferred;
  for (let s = 0; s + size <= inv.capacity; s++) if (runIsFree(inv, s, size)) return s;
  return -1;
}

/** Packs entries toward slot 0, keeping their order. */
export function compact(inv: Inventory): Inventory {
  let next = 0;
  const entries = inv.entries.map((e) => {
    const moved = { ...e, slot: next };
    next += e.size;
    return moved;
  });
  return { capacity: inv.capacity, entries };
}

/**
 * Adds an item, into `preferred` if that run is free, else the first free run.
 * If the free slots are scattered, the inventory is packed first. Returns null
 * when there isn't room.
 */
export function addItem(inv: Inventory, entry: NewEntry, preferred = -1): Inventory | null {
  if (!hasRoomFor(inv, entry.size)) return null;
  if (inv.entries.some((e) => e.uid === entry.uid)) throw new Error(`item ${entry.uid} is already in the inventory`);
  let base = inv;
  let slot = findFreeSlot(base, entry.size, preferred);
  if (slot < 0) {
    base = compact(inv);
    slot = findFreeSlot(base, entry.size);
  }
  const entries = [...base.entries, { ...entry, slot }].sort((a, b) => a.slot - b.slot);
  return { capacity: inv.capacity, entries };
}

/** Removes the entry occupying `slot`. Returns null if the slot is empty. */
export function removeAt(inv: Inventory, slot: number): { inventory: Inventory; entry: InventoryEntry } | null {
  const entry = entryAt(inv, slot);
  if (!entry) return null;
  return { inventory: { capacity: inv.capacity, entries: inv.entries.filter((e) => e !== entry) }, entry };
}

/** How many of `item` the inventory holds. */
export function countItem(inv: Inventory, item: string): number {
  return inv.entries.reduce((n, e) => n + (e.item === item ? 1 : 0), 0);
}

/**
 * Removes `count` of each listed item (repairs use parts up). Returns null,
 * changing nothing, if any of them is short.
 */
export function removeItems(inv: Inventory, needs: readonly { item: string; count: number }[]): Inventory | null {
  let entries = inv.entries;
  for (const need of needs) {
    for (let i = 0; i < need.count; i++) {
      const at = entries.findIndex((e) => e.item === need.item);
      if (at < 0) return null;
      entries = entries.filter((_, j) => j !== at);
    }
  }
  return { capacity: inv.capacity, entries };
}
