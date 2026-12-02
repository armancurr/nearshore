import type { EscapeDef, ItemDef } from '@nearshore/content';
import {
  createEscapeState,
  inspectEscape,
  remainingFaults,
  type EscapeState,
  type Inventory,
  type Vec3,
} from '@nearshore/sim';
import type { FaultView, Hud } from '../hud/hud.ts';
import type { InputManager } from '../input/input.ts';
import type { Interactable } from '../player/interact.ts';
import type { StationSite } from '../world/station.ts';

/** The fault list opens by itself within this distance of the pad edge, and closes beyond it. */
const NEAR_MARGIN = 10;

export interface EscapeDeps {
  def: EscapeDef;
  items: readonly ItemDef[];
  site: StationSite;
  hud: Hud;
  icons: ReadonlyMap<string, string>;
  matchSeed: number;
  /** Radius of the site's level pad. */
  padRadius: number;
}

/**
 * One escape site (§4, §5.1): its fault state for this match, the console
 * players inspect, and the fault list in the HUD. Phase 3 adds repairs and
 * the launch on top of this.
 */
export function createEscape({ def, items, site, hud, icons, matchSeed, padRadius }: EscapeDeps) {
  let state: EscapeState = createEscapeState(def, matchSeed);
  const names = new Map(items.map((i) => [i.id, i.name]));
  const faultDefs = new Map(def.faults.map((f) => [f.id, f]));
  let open = false;
  let wasNear = false;

  const consoleTarget: Interactable = {
    ...site.console,
    aimHeight: 0,
    prompt: () =>
      state.inspected
        ? { text: open ? 'Hide fault list' : `Review faults (${remainingFaults(state)} left)` }
        : { text: `Inspect ${def.name}` },
    interact: () => {
      if (!state.inspected) {
        state = inspectEscape(state);
        open = true;
        hud.toast(`${state.faults.length} faults found`);
      } else {
        open = !open;
      }
    },
  };

  const faultViews = (inventory: Inventory): FaultView[] => {
    const carried = new Map<string, number>();
    for (const e of inventory.entries) carried.set(e.item, (carried.get(e.item) ?? 0) + 1);
    return state.faults.map((f) => {
      const fault = faultDefs.get(f.id)!;
      const { parts, tool, seconds } = fault.repair;
      return {
        name: fault.name,
        symptom: fault.symptom,
        at: fault.at,
        fixed: f.fixed,
        seconds,
        needs: [
          ...parts.map((p) => ({
            label: `${p.count > 1 ? `${p.count}× ` : ''}${names.get(p.item) ?? p.item}`,
            icon: icons.get(p.item),
            have: (carried.get(p.item) ?? 0) >= p.count,
            tool: false,
          })),
          ...(tool ? [{ label: names.get(tool) ?? tool, icon: icons.get(tool), have: carried.has(tool), tool: true }] : []),
        ],
      };
    });
  };

  return {
    get state(): EscapeState {
      return state;
    },
    interactables: [consoleTarget] as const,

    update(input: InputManager, feet: Vec3, inventory: Inventory) {
      const dist = Math.hypot(feet.x - site.center.x, feet.z - site.center.z);
      const near = dist < padRadius + NEAR_MARGIN;
      if (state.inspected) {
        if (near !== wasNear) open = near;
        if (input.pressed('journal')) open = !open;
      }
      wasNear = near;

      const left = remainingFaults(state);
      site.setAllFixed(state.inspected && left === 0);
      hud.setObjective(
        !state.inspected
          ? `${def.name} · ${near ? 'inspect the console in the control hut' : `${Math.round(dist)} m · on the summit`}`
          : `${def.name} · ${state.faults.length - left} / ${state.faults.length} faults fixed`,
      );
      hud.setFaults(
        state.inspected && open
          ? {
              title: def.name,
              summary: left === 0 ? 'All faults fixed' : `${left} of ${state.faults.length} faults to repair`,
              faults: faultViews(inventory),
            }
          : null,
      );
    },
  };
}
