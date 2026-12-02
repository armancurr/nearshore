import { formatClock, matchPhaseAt, remainingMs, type MatchPhase } from '@nearshore/sim';

const PHASE_LABEL: Record<MatchPhase, string> = {
  day: 'Day',
  night: 'Night',
  collapse: 'Collapse',
  ended: 'World ended',
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from index.html`);
  return el as T;
};

/** One hotbar entry: an item covering `size` slots from `slot`. */
export interface HotbarItem {
  slot: number;
  size: number;
  name: string;
  icon: string | undefined;
}

const TOAST_MS = 2200;

/** HTML/CSS overlay on top of the canvas (§6.1). */
export function createHud() {
  const clockTime = $('clock-time');
  const clockPhase = $('clock-phase');
  const clockScale = $('clock-scale');
  const crosshair = $('crosshair');
  const debug = $('debug');
  const overlay = $('overlay');
  const overlayAction = $('overlay-action');
  const prompt = $('prompt');
  const promptKey = $('prompt-key');
  const promptText = $('prompt-text');
  const toastEl = $('toast');
  const held = $('held');
  const heldName = $('held-name');
  const heldDescription = $('held-description');
  const hotbar = $('hotbar');
  let lastClock = '';
  let lastHotbar = '';
  let lastPrompt = '';
  let toastTimer = 0;

  return {
    setLoading(text: string) {
      overlayAction.textContent = text;
      overlay.dataset.state = 'loading';
    },
    setError(text: string) {
      overlayAction.textContent = text;
      overlay.dataset.state = 'error';
    },
    /** Shows the pause/start overlay when not playing. */
    setPlaying(playing: boolean) {
      overlay.hidden = playing;
      crosshair.hidden = !playing;
      if (!playing) {
        overlay.dataset.state = 'ready';
        overlayAction.textContent = 'Click to play · or press any button on a gamepad';
      }
    },
    setClock(elapsedMs: number, timeScale: number) {
      const text = formatClock(remainingMs(elapsedMs));
      if (text !== lastClock) {
        lastClock = text;
        clockTime.textContent = text;
        const phase = matchPhaseAt(elapsedMs);
        clockPhase.textContent = PHASE_LABEL[phase];
        clockPhase.dataset.phase = phase;
      }
      clockScale.hidden = timeScale === 1;
      clockScale.textContent = `×${timeScale}`;
    },
    /** Rebuilds the hotbar when its contents or selection change. */
    setHotbar(capacity: number, items: readonly HotbarItem[], selected: number) {
      const key = `${capacity}|${selected}|${items.map((i) => `${i.slot}:${i.size}:${i.name}`).join(',')}`;
      if (key === lastHotbar) return;
      lastHotbar = key;
      hotbar.style.setProperty('--slots', String(capacity));
      const cells: HTMLElement[] = [];
      for (let slot = 0; slot < capacity; ) {
        const item = items.find((i) => i.slot === slot);
        const size = item?.size ?? 1;
        const li = document.createElement('li');
        li.style.gridColumn = `${slot + 1} / span ${size}`;
        if (selected >= slot && selected < slot + size) li.dataset.selected = '';
        const label = document.createElement('kbd');
        label.textContent = String(slot + 1);
        li.append(label);
        if (item) {
          li.title = item.name;
          if (item.icon) {
            const img = document.createElement('img');
            img.src = item.icon;
            img.alt = item.name;
            li.append(img);
          } else {
            li.append(item.name);
          }
        }
        cells.push(li);
        slot += size;
      }
      hotbar.replaceChildren(...cells);
    },
    /** The name and blurb of the selected item (null hides it). */
    setHeld(item: { name: string; description: string } | null) {
      held.hidden = !item;
      if (item) {
        heldName.textContent = item.name;
        heldDescription.textContent = item.description;
      }
    },
    /** "E  Pick up Fuel Can" under the crosshair; `blocked` shows it as not possible. */
    setPrompt(text: string | null, keyLabel = 'E', blocked = false) {
      const key = text === null ? '' : `${keyLabel}|${text}|${blocked}`;
      if (key === lastPrompt) return;
      lastPrompt = key;
      prompt.hidden = text === null;
      if (text === null) return;
      promptKey.textContent = keyLabel;
      promptText.textContent = text;
      prompt.toggleAttribute('data-blocked', blocked);
    },
    /** A short message that fades on its own. */
    toast(text: string, tone: 'info' | 'warn' = 'info') {
      toastEl.textContent = text;
      toastEl.dataset.tone = tone;
      toastEl.hidden = false;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl.hidden = true;
      }, TOAST_MS);
    },
    toggleDebug() {
      debug.hidden = !debug.hidden;
    },
    get debugVisible() {
      return !debug.hidden;
    },
    setDebug(text: string) {
      debug.textContent = text;
    },
  };
}

export type Hud = ReturnType<typeof createHud>;
