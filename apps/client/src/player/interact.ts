import { findInteractTarget, type AimPoint, type Vec3 } from '@nearshore/sim';
import type { Hud } from '../hud/hud.ts';
import type { InputManager } from '../input/input.ts';

export interface InteractPrompt {
  text: string;
  /** Shown as not possible right now. */
  blocked?: boolean;
  /** Key hint; defaults to "E". */
  key?: string;
  /** 0–1 progress bar under the prompt (hold-to-repair). */
  progress?: number;
}

/** Something the player can aim at and use with E: an item on the ground, a console, a repair spot. */
export interface Interactable extends AimPoint {
  prompt(): InteractPrompt;
  /** A press of E. Return true to ignore E being held until it's released (so a press doesn't roll into a hold). */
  interact?(): boolean | void;
  /** Called every frame E is held on this target, with the frame time in ms. */
  hold?(dtMs: number): void;
  /** Called when the crosshair moves onto (true) or off (false) this target. */
  highlight?(on: boolean): void;
}

/**
 * One interaction target at a time (§5.4): every system offers its
 * interactables each frame, the one under the crosshair gets the prompt and E.
 */
export function createInteraction(hud: Hud) {
  let current: Interactable | null = null;
  let holdLocked = false;

  return {
    update(input: InputManager, eye: Vec3, dir: Vec3, candidates: Iterable<Interactable>, dtMs: number) {
      const target = input.active ? findInteractTarget(eye, dir, candidates) : null;
      if (target !== current) {
        current?.highlight?.(false);
        target?.highlight?.(true);
        current = target;
      }
      if (!input.held('interact')) holdLocked = false;
      if (!target) {
        hud.setPrompt(null);
        return;
      }
      if (input.pressed('interact') && target.interact?.() === true) holdLocked = true;
      if (input.held('interact') && !holdLocked) target.hold?.(dtMs);
      const prompt = target.prompt();
      hud.setPrompt(prompt.text, prompt.key ?? 'E', prompt.blocked ?? false, prompt.progress);
    },
  };
}
