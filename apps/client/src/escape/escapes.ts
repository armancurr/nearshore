import * as THREE from 'three';
import type { EscapeDef, ItemDef } from '@nearshore/content';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import type { LaunchHold, MatchOutcome, SiteLayout, Terrain, Vec3 } from '@nearshore/sim';
import type { Hud } from '../hud/hud.ts';
import type { MapMarker } from '../hud/map.ts';
import type { InputManager } from '../input/input.ts';
import type { Interactable } from '../player/interact.ts';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from '../world/props.ts';
import type { EscapeSite } from '../world/site-kit.ts';
import { buildCanopyBalloon, buildRadioMast, buildSilo, buildSunkenPod } from '../world/sites.ts';
import { buildSummitStation } from '../world/station.ts';
import { createEscape, type InventoryAccess } from './escape.ts';
import { createLaunchView } from './launch-view.ts';

export interface EscapesDeps {
  layouts: readonly SiteLayout[];
  defs: readonly EscapeDef[];
  items: readonly ItemDef[];
  hud: Hud;
  icons: ReadonlyMap<string, string>;
  inventory: InventoryAccess;
  matchSeed: number;
  scene: THREE.Scene;
  palette: Palette;
  props: ItemModels;
  ground: Pick<Terrain, 'heightAt'>;
  islandName(index: number): string;
  /** Lightning: holds the countdown of escapes whose launch has `weatherHold`. */
  held?: LaunchHold;
}

/** The site's look, by the layout's kind. */
function buildSite(layout: SiteLayout, palette: Palette, props: ItemModels): EscapeSite {
  switch (layout.kind) {
    case 'rocket_pad':
      return buildSummitStation(layout, palette, props);
    case 'radio_mast':
      return buildRadioMast(layout, palette, props);
    case 'silo':
      return buildSilo(layout, palette, props);
    case 'pod':
      return buildSunkenPod(layout, palette, props);
    case 'balloon':
      return buildCanopyBalloon(layout, palette, props);
  }
}

/**
 * Every escape in this match (§4): one site, fault state and launch view each.
 * The nearest escape is "in focus" and owns the objective line and the fault
 * list; any of them can be repaired and launched. The first launch to reach
 * liftoff wins the match.
 */
export function createEscapes(deps: EscapesDeps) {
  const entries = deps.layouts.map((layout) => {
    const def = deps.defs.find((d) => d.id === layout.escape);
    if (!def) throw new Error(`escape "${layout.escape}" missing from content`);
    const site = buildSite(layout, deps.palette, deps.props);
    deps.scene.add(site.group);
    const island = deps.islandName(layout.island);
    const escape = createEscape({
      def,
      items: deps.items,
      site,
      hud: deps.hud,
      icons: deps.icons,
      inventory: deps.inventory,
      matchSeed: deps.matchSeed,
      padRadius: layout.padRadius,
      where: `${def.where}, ${island}`,
      held: deps.held,
    });
    const launchView = createLaunchView(deps.scene, site, deps.ground, deps.palette);
    return { def, layout, site, escape, launchView, island };
  });
  type Entry = (typeof entries)[number];
  let focus: Entry | null = entries[0] ?? null;

  return {
    entries,
    /** The escape the HUD follows: the nearest one. */
    get focus(): Entry | null {
      return focus;
    },

    /**
     * The escape counting down to liftoff, if any, with the ms left and
     * whether the player is aboard: at once for a `board` launch, only for
     * the pickup at the end of a `hold` one; `holding` while lightning stops the clock.
     */
    launching(elapsedMs: number): { entry: Entry; remainingMs: number; aboard: boolean; holding: boolean } | null {
      for (const entry of entries) {
        const remainingMs = entry.escape.launchRemaining(elapsedMs);
        if (remainingMs === null) continue;
        const aboard = entry.def.launch.mode === 'board' || remainingMs <= entry.site.launch.cinematicLead * 1000;
        return { entry, remainingMs, aboard, holding: entry.escape.holding(elapsedMs) };
      }
      return null;
    },

    /** Plays each site's machinery and vehicle; `liftedOff` is the escape that has left and how long ago (s). */
    animate(elapsedMs: number, liftedOff: { entry: Entry | null; seconds: number } | null, dt: number, time: number) {
      for (const entry of entries) {
        const remainingMs = entry.escape.launchRemaining(elapsedMs);
        const toLiftoff =
          remainingMs === null ? null : remainingMs > 0 ? remainingMs / 1000 : liftedOff?.entry === entry ? -liftedOff.seconds : 0;
        entry.site.animate(toLiftoff, dt, time);
      }
    },

    /** Escaped as soon as any escape lifts off; lost at 30:00. */
    outcome(elapsedMs: number): { outcome: MatchOutcome; entry: Entry | null } {
      for (const entry of entries) {
        const outcome = entry.escape.outcome(elapsedMs);
        if (outcome.kind === 'escaped') return { outcome, entry };
      }
      return { outcome: elapsedMs >= MATCH_DURATION_MS ? { kind: 'lost' } : { kind: 'playing' }, entry: focus };
    },

    *interactables(): Generator<Interactable> {
      for (const entry of entries) yield* entry.escape.interactables();
    },

    beginFrame(elapsedMs: number) {
      for (const entry of entries) entry.escape.beginFrame(elapsedMs);
    },

    update(input: InputManager, feet: Vec3, time: number) {
      let best = Infinity;
      for (const entry of entries) {
        const d = entry.escape.distanceTo(feet.x, feet.z);
        if (d < best) {
          best = d;
          focus = entry;
        }
      }
      for (const entry of entries) entry.escape.update(input, feet, time, entry === focus);
    },

    markers(): MapMarker[] {
      return entries.map((e) => ({ x: e.site.center.x, z: e.site.center.z, label: e.def.name, kind: 'site' }));
    },

    /** Dev: inspect and fix every fault of every escape. */
    fixAll() {
      for (const entry of entries) entry.escape.fixAll();
    },
  };
}

export type Escapes = ReturnType<typeof createEscapes>;
