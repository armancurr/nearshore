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

/** HTML/CSS overlay on top of the canvas (§6.1). */
export function createHud() {
  const clockTime = $('clock-time');
  const clockPhase = $('clock-phase');
  const clockScale = $('clock-scale');
  const crosshair = $('crosshair');
  const debug = $('debug');
  const overlay = $('overlay');
  const overlayAction = $('overlay-action');
  let lastClock = '';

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
