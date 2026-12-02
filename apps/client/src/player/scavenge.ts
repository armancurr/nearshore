import type { ItemDef } from '@nearshore/content';
import { INVENTORY_SLOTS } from '@nearshore/shared';
import {
  addItem,
  CRATE_OPENER,
  createInventory,
  dropPosition,
  entryAt,
  hasRoomFor,
  countItem,
  removeAt,
  type Inventory,
  type LootSpot,
  type Vec3,
  type WorldItem,
} from '@nearshore/sim';
import type { Hud } from '../hud/hud.ts';
import type { Interactable } from './interact.ts';
import type { InputManager } from '../input/input.ts';
import type { Viewmodel } from './viewmodel.ts';
import type { WorldItemsView } from '../world/world-items.ts';

/** Prying a locked crate open, ms (with a crowbar). */
const PRY_MS = 1600;

export interface ScavengeDeps {
  /** Loot spots in the places (§Phase 8) and what each holds this match. */
  spots: readonly LootSpot[];
  contents: ReadonlyMap<string, readonly string[]>;
  ground: { heightAt(x: number, z: number): number };
  items: readonly ItemDef[];
  view: WorldItemsView;
  viewmodel: Viewmodel;
  hud: Hud;
  icons: ReadonlyMap<string, string>;
}

export interface ScavengeFrame {
  feet: Vec3;
  yaw: number;
}

/**
 * Scavenging (§5.4, Phase 2): items in the world (offered as interactables:
 * E picks up), dropping (G) and choosing a slot. Rules come from `@nearshore/sim`;
 * this wires them to input, rendering and the HUD. Single player for now;
 * Phase 4 moves the decisions to the server.
 */
export function createScavenging({ spots, contents, ground, items, view, viewmodel, hud, icons }: ScavengeDeps) {
  const defs = new Map(items.map((d) => [d.id, d]));
  const def = (id: string) => {
    const d = defs.get(id);
    if (!d) throw new Error(`unknown item "${id}"`);
    return d;
  };
  const world = new Map<number, WorldItem>();
  let inventory: Inventory = createInventory(INVENTORY_SLOTS);
  let selected = 0;
  let nextUid = 1;

  const targets = new Map<number, Interactable>();

  const place = (item: WorldItem) => {
    world.set(item.uid, item);
    view.add(item);
    nextUid = Math.max(nextUid, item.uid + 1);
    targets.set(item.uid, {
      x: item.x,
      y: item.y,
      z: item.z,
      prompt: () => {
        const d = def(item.item);
        return hasRoomFor(inventory, d.slots)
          ? { text: `Pick up ${d.name}` }
          : { text: `${d.name} · no room (${d.slots} slots)`, blocked: true };
      },
      interact: () => pickUp(item),
      highlight: (on) => view.setHighlighted(on ? item.uid : null),
    });
  };

  /** A few items set down around a point, facing `rotY`. */
  const setDown = (list: readonly string[], x: number, y: number, z: number, rotY: number) => {
    list.forEach((item, k) => {
      const a = rotY + k * 2.1;
      const r = k === 0 ? 0 : 0.22;
      place({ uid: nextUid, item, x: x + Math.cos(a) * r, y, z: z + Math.sin(a) * r, rotY: rotY + k * 0.9 });
    });
  };

  // Loose items on surfaces; crates are opened first.
  const crates = new Map<string, Interactable>();
  for (const spot of spots) {
    const list = contents.get(spot.id) ?? [];
    if (spot.kind === 'surface') {
      setDown(list, spot.x, spot.y, spot.z, spot.rotY);
      continue;
    }
    const locked = spot.kind === 'locked_crate';
    let pried = 0;
    const open = () => {
      crates.delete(spot.id);
      setDown(list, spot.x, spot.y, spot.z, spot.rotY);
      hud.toast(list.length > 0 ? `Crate: ${list.map((i) => def(i).name).join(', ')}` : 'The crate is empty');
    };
    crates.set(spot.id, {
      x: spot.x,
      y: spot.y - 0.25,
      z: spot.z,
      prompt: () => {
        if (!locked) return { text: 'Open the crate' };
        if (countItem(inventory, CRATE_OPENER) === 0) return { text: 'Locked crate · needs a Crowbar', blocked: true };
        return { text: pried > 0 ? 'Prying it open…' : 'Pry the crate open', key: 'Hold E', ...(pried > 0 ? { progress: pried / PRY_MS } : {}) };
      },
      ...(locked
        ? {
            hold: (dtMs: number) => {
              if (countItem(inventory, CRATE_OPENER) === 0) return;
              pried += dtMs;
              if (pried >= PRY_MS) open();
            },
          }
        : { interact: () => open() }),
    });
  }

  /** Slot starts you can stop on: each item's first slot, and every empty slot. */
  const stops = () => {
    const out: number[] = [];
    for (let slot = 0; slot < inventory.capacity; ) {
      out.push(slot);
      slot += entryAt(inventory, slot)?.size ?? 1;
    }
    return out;
  };

  const step = (delta: number) => {
    const list = stops();
    const owner = entryAt(inventory, selected);
    const here = list.indexOf(owner ? owner.slot : selected);
    selected = list[(((here + delta) % list.length) + list.length) % list.length]!;
  };

  const refreshHud = () => {
    hud.setHotbar(
      inventory.capacity,
      inventory.entries.map((e) => ({ slot: e.slot, size: e.size, name: def(e.item).name, icon: icons.get(e.item) })),
      selected,
    );
    const held = entryAt(inventory, selected);
    const heldDef = held ? def(held.item) : null;
    viewmodel.hold(heldDef);
    hud.setHeld(heldDef);
  };

  const pickUp = (target: WorldItem) => {
    const d = def(target.item);
    // Into the selected slot if it's free; otherwise wherever there's room.
    const next = addItem(inventory, { uid: target.uid, item: target.item, size: d.slots }, entryAt(inventory, selected) ? -1 : selected);
    if (!next) {
      hud.toast(`No room for the ${d.name}: it takes ${d.slots} slots`, 'warn');
      return;
    }
    // Empty hands take what you just picked up.
    if (!entryAt(inventory, selected)) selected = next.entries.find((e) => e.uid === target.uid)!.slot;
    inventory = next;
    world.delete(target.uid);
    targets.delete(target.uid);
    view.remove(target.uid);
    refreshHud();
  };

  const drop = (frame: ScavengeFrame) => {
    const removed = removeAt(inventory, selected);
    if (!removed) return;
    inventory = removed.inventory;
    selected = removed.entry.slot;
    const at = dropPosition(frame.feet, frame.yaw, ground.heightAt);
    place({ uid: removed.entry.uid, item: removed.entry.item, ...at, rotY: frame.yaw });
  };

  refreshHud();

  return {
    get inventory(): Inventory {
      return inventory;
    },
    /** Replaces the inventory after another system changed it (a repair used parts up). */
    setInventory(next: Inventory) {
      inventory = next;
      refreshHud();
    },
    worldItems: (): IterableIterator<WorldItem> => world.values(),
    /** Items on the ground and unopened crates, as interaction targets. */
    *interactables(): Generator<Interactable> {
      yield* targets.values();
      yield* crates.values();
    },

    update(input: InputManager, frame: ScavengeFrame) {
      for (let i = 0; i < inventory.capacity; i++) {
        if (input.pressed(`slot${i + 1}` as 'slot1')) selected = i;
      }
      if (input.pressed('slotNext')) step(1);
      if (input.pressed('slotPrev')) step(-1);
      const wheel = input.consumeWheel();
      if (wheel !== 0) step(wheel);

      if (input.pressed('drop')) drop(frame);
      refreshHud();
    },

    /** Dev helper: put an item straight into the inventory. */
    give(item: string): boolean {
      const d = def(item);
      const next = addItem(inventory, { uid: nextUid++, item, size: d.slots }, selected);
      if (next) inventory = next;
      refreshHud();
      return next !== null;
    },
  };
}
