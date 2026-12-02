import type { EscapeDef, FaultDef, ItemDef } from '@nearshore/content';
import {
  abortLaunch,
  canLaunch,
  createEscapeState,
  inspectEscape,
  launchRemainingMs,
  matchOutcome,
  type LaunchHold,
  missingForRepair,
  remainingFaults,
  repairStep,
  startLaunch,
  type EscapeState,
  type FaultState,
  type Inventory,
  type MatchOutcome,
  type Vec3,
} from '@nearshore/sim';
import type { FaultView, Hud } from '../hud/hud.ts';
import type { InputManager } from '../input/input.ts';
import type { Interactable, InteractPrompt } from '../player/interact.ts';
import type { EscapeSite } from '../world/site-kit.ts';

/** The fault list opens by itself within this distance of the pad edge, and closes beyond it. */
const NEAR_MARGIN = 10;

/** The player's inventory, owned by scavenging; repairs use parts up. */
export interface InventoryAccess {
  get(): Inventory;
  set(inventory: Inventory): void;
}

export interface EscapeDeps {
  def: EscapeDef;
  items: readonly ItemDef[];
  site: EscapeSite;
  hud: Hud;
  icons: ReadonlyMap<string, string>;
  inventory: InventoryAccess;
  matchSeed: number;
  /** Radius of the site's level pad. */
  padRadius: number;
  /** Where the site is, for the objective line when far away, e.g. "on the summit of Harrow Ridge". */
  where: string;
  /** Holds the countdown at a match time (lightning), for launches with `weatherHold`. */
  held?: LaunchHold | undefined;
}

/**
 * One escape site (§4, §5.1): its fault state for this match, the console
 * players inspect, the repair spots (hold E with the parts and tool), the
 * launch, and the fault list in the HUD. Rules come from `@nearshore/sim`.
 */
export function createEscape({ def, items, site, hud, icons, inventory, matchSeed, padRadius, where, held: weatherHeld }: EscapeDeps) {
  let state: EscapeState = createEscapeState(def, matchSeed);
  const names = new Map(items.map((i) => [i.id, i.name]));
  const faultDefs = new Map(def.faults.map((f) => [f.id, f]));
  const countdownMs = def.launch.countdownSeconds * 1000;
  const hold = def.launch.mode === 'hold';
  const held = def.launch.weatherHold ? weatherHeld : undefined;
  /** A `hold` launch's zone: around the launch spot. */
  const zone = site.spots.get(def.launch.spot)!;
  let open = false;
  let wasNear = false;
  /** Match time of the latest update, for starting the launch. */
  let now = 0;
  /** The fault being worked on this frame (the prompt shows "Repairing…"). */
  let repairing: string | null = null;

  for (const spot of [...def.faults.map((f) => f.spot), def.launch.spot]) {
    if (!site.spots.has(spot)) throw new Error(`escape "${def.id}" needs spot "${spot}", which the site doesn't have`);
  }

  const faultDef = (id: string): FaultDef => faultDefs.get(id)!;
  const itemName = (id: string) => names.get(id) ?? id;
  /** This match's faults at a spot. */
  const faultsAt = (spot: string): FaultState[] => state.faults.filter((f) => faultDef(f.id).spot === spot);
  const openFaultAt = (spot: string) => faultsAt(spot).find((f) => !f.fixed);

  const listMissing = (missing: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const id of missing) counts.set(id, (counts.get(id) ?? 0) + 1);
    return [...counts].map(([id, n]) => `${n > 1 ? `${n}× ` : ''}${itemName(id)}`).join(', ');
  };

  const repairPrompt = (fault: FaultState): InteractPrompt => {
    const fd = faultDef(fault.id);
    const missing = missingForRepair(inventory.get(), fd.repair);
    const progress = fault.progressMs / (fd.repair.seconds * 1000);
    if (missing.length > 0) {
      return { text: `${fd.name} · needs ${listMissing(missing)}`, blocked: true, ...(progress > 0 ? { progress } : {}) };
    }
    if (repairing === fault.id) return { text: `Repairing ${fd.name}…`, key: 'Hold E', progress };
    return { text: `Repair ${fd.name} (${fd.repair.seconds} s)`, key: 'Hold E', ...(progress > 0 ? { progress } : {}) };
  };

  const repair = (fault: FaultState, dtMs: number) => {
    const fd = faultDef(fault.id);
    const result = repairStep(state, inventory.get(), fault.id, fd.repair, dtMs);
    if (!result.ok) return;
    repairing = fault.id;
    state = result.escape;
    if (result.inventory !== inventory.get()) inventory.set(result.inventory);
    if (result.done) {
      const left = remainingFaults(state);
      hud.toast(left === 0 ? `${fd.name} fixed · all faults fixed, ${def.launch.prompt.toLowerCase()}` : `${fd.name} fixed · ${left} to go`);
    }
  };

  /** Interactable for one spot, or null when there's nothing to do there right now. */
  const spotTarget = (spot: string, at: Vec3): Interactable | null => {
    const isConsole = spot === 'console';
    const isLaunch = spot === def.launch.spot;
    if (state.launchStartedMs !== null) return null;

    if (!state.inspected) {
      if (isConsole) {
        return {
          ...at,
          aimHeight: 0,
          prompt: () => ({ text: `Inspect ${def.name}` }),
          interact: () => {
            state = inspectEscape(state);
            open = true;
            hud.toast(`${state.faults.length} faults found · repair spots are lit`);
            return true;
          },
        };
      }
      if (isLaunch) return { ...at, aimHeight: 0, prompt: () => ({ text: `Locked out · ${def.inspectHint}`, blocked: true }) };
      return null;
    }

    const fault = openFaultAt(spot);
    if (fault) {
      return {
        ...at,
        aimHeight: 0,
        prompt: () => repairPrompt(openFaultAt(spot) ?? fault),
        hold: (dtMs) => {
          const current = openFaultAt(spot);
          if (current) repair(current, dtMs);
        },
      };
    }
    if (isLaunch) {
      return {
        ...at,
        aimHeight: 0,
        prompt: () =>
          canLaunch(state)
            ? { text: def.launch.prompt }
            : { text: `Locked out · ${remainingFaults(state)} faults left`, blocked: true },
        interact: () => {
          if (!canLaunch(state)) return true;
          state = startLaunch(state, now);
          open = false;
          return true;
        },
      };
    }
    if (isConsole) {
      return {
        ...at,
        aimHeight: 0,
        prompt: () => ({ text: open ? 'Hide fault list' : `Review faults (${remainingFaults(state)} left)` }),
        interact: () => {
          open = !open;
          return true;
        },
      };
    }
    return null;
  };

  const faultViews = (inv: Inventory): FaultView[] =>
    state.faults.map((f) => {
      const fault = faultDef(f.id);
      const { parts, tool, seconds } = fault.repair;
      const missing = new Set(missingForRepair(inv, fault.repair));
      return {
        name: fault.name,
        symptom: fault.symptom,
        at: fault.at,
        fixed: f.fixed,
        seconds,
        progress: f.progressMs / (seconds * 1000),
        needs: [
          ...parts.map((p) => ({
            label: `${p.count > 1 ? `${p.count}× ` : ''}${itemName(p.item)}`,
            icon: icons.get(p.item),
            have: !missing.has(p.item),
            tool: false,
          })),
          ...(tool ? [{ label: itemName(tool), icon: icons.get(tool), have: !missing.has(tool), tool: true }] : []),
        ],
      };
    });

  const updateLamps = () => {
    for (const spot of site.spots.keys()) {
      const here = faultsAt(spot);
      let status: 'off' | 'broken' | 'fixed' = 'off';
      if (state.inspected) {
        if (here.some((f) => !f.fixed)) status = 'broken';
        else if (here.length > 0 || (spot === def.launch.spot && canLaunch(state))) status = 'fixed';
      }
      site.setSpotStatus(spot, status);
    }
  };

  return {
    get state(): EscapeState {
      return state;
    },
    countdownMs,

    /** Repair, inspect and boarding targets for this frame. */
    *interactables(): Generator<Interactable> {
      for (const [spot, at] of site.spots) {
        const target = spotTarget(spot, at);
        if (target) yield target;
      }
    },

    /** Ms left before liftoff, or null if not launching. */
    launchRemaining(elapsedMs: number): number | null {
      return launchRemainingMs(state, elapsedMs, countdownMs, held);
    },

    /** True while lightning holds this escape's countdown. */
    holding(elapsedMs: number): boolean {
      return state.launchStartedMs !== null && held !== undefined && held(elapsedMs);
    },

    outcome(elapsedMs: number): MatchOutcome {
      return matchOutcome(state, elapsedMs, countdownMs, held);
    },

    /** Call before interaction each frame. */
    beginFrame(elapsedMs: number) {
      now = elapsedMs;
      repairing = null;
    },

    /** Distance from (x, z) to the site's center, horizontally. */
    distanceTo(x: number, z: number): number {
      return Math.hypot(x - site.center.x, z - site.center.z);
    },

    /** Per frame. Only the escape in focus (the nearest) drives the objective line and the fault list. */
    update(input: InputManager, feet: Vec3, time: number, focused: boolean) {
      const dist = Math.hypot(feet.x - site.center.x, feet.z - site.center.z);
      // A `hold` launch: stay in the zone until the pickup, or it's called off.
      const remaining = launchRemainingMs(state, now, countdownMs, held);
      const fromZone = Math.hypot(feet.x - zone.x, feet.z - zone.z);
      if (hold && remaining !== null && remaining > 0 && fromZone > def.launch.holdRadius) {
        state = abortLaunch(state);
        hud.toast(`You left the landing zone · ${def.name} called off the pickup`);
      }
      const near = dist < padRadius + NEAR_MARGIN;
      if (state.inspected) {
        if (near !== wasNear) open = near;
        if (focused && input.pressed('journal')) open = !open;
      }
      wasNear = near;

      const left = remainingFaults(state);
      const launching = state.launchStartedMs !== null;
      site.setAllFixed(state.inspected && left === 0);
      updateLamps();
      site.update(time);
      if (!focused) return;
      const leftS = remaining === null ? 0 : Math.ceil(remaining / 1000);
      const clock = `${Math.floor(leftS / 60)}:${String(leftS % 60).padStart(2, '0')}`;
      const edge = def.launch.holdRadius - fromZone;
      hud.setObjective(
        launching
          ? hold
            ? `${held?.(now) ? `Pickup holding for lightning · ${clock}` : `Pickup inbound · ${clock}`} · ${edge < 6 ? `edge of the landing zone, ${Math.max(0, Math.round(edge))} m` : 'stay near the pad'}`
            : ''
          : !state.inspected
            ? `${def.name} · ${near ? def.inspectHint : `${Math.round(dist)} m · ${where}`}`
            : left > 0
              ? `${def.name} · ${state.faults.length - left} / ${state.faults.length} faults fixed`
              : `${def.name} · ready · ${def.launch.prompt.toLowerCase()}`,
      );
      hud.setFaults(
        state.inspected && open && !launching
          ? {
              title: def.name,
              summary: left === 0 ? 'All faults fixed' : `${left} of ${state.faults.length} faults to repair · hold E at the lit spot`,
              faults: faultViews(inventory.get()),
            }
          : null,
      );
    },

    /** Dev helper: inspect and fix every fault. */
    fixAll() {
      state = { ...inspectEscape(state), faults: state.faults.map((f) => ({ ...f, fixed: true })) };
    },

    /** Dev helper: fix everything and start the launch now. */
    launchNow() {
      state = startLaunch({ ...inspectEscape(state), faults: state.faults.map((f) => ({ ...f, fixed: true })) }, now);
    },
  };
}
