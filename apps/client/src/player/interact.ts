import { findInteractTarget, type AimPoint, type Vec3 } from '@nearshore/sim';
import type { Hud } from '../hud/hud.ts';
import type { InputManager } from '../input/input.ts';

/** Something the player can aim at and use with E: an item on the ground, a console. */
export interface Interactable extends AimPoint {
  /** Prompt under the crosshair; `blocked` shows it as not possible right now. */
  prompt(): { text: string; blocked?: boolean };
  interact(): void;
  /** Called when the crosshair moves onto (true) or off (false) this target. */
  highlight?(on: boolean): void;
}

/**
 * One interaction target at a time (§5.4): every system offers its
 * interactables each frame, the one under the crosshair gets the prompt and E.
 */
export function createInteraction(hud: Hud) {
  let current: Interactable | null = null;

  return {
    update(input: InputManager, eye: Vec3, dir: Vec3, candidates: Iterable<Interactable>) {
      const target = input.active ? findInteractTarget(eye, dir, candidates) : null;
      if (target !== current) {
        current?.highlight?.(false);
        target?.highlight?.(true);
        current = target;
      }
      if (!target) {
        hud.setPrompt(null);
        return;
      }
      const prompt = target.prompt();
      hud.setPrompt(prompt.text, 'E', prompt.blocked ?? false);
      if (input.pressed('interact')) target.interact();
    },
  };
}
