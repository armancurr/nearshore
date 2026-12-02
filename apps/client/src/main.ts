import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { applyPaletteToCss, palette } from './theme/palette.ts';
import { createHud } from './hud/hud.ts';
import { createGraphicsSettings } from './hud/graphics-settings.ts';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || window.location.origin;

applyPaletteToCss(palette);

const $ = (id: string) => document.getElementById(id)!;

const hud = createHud();
const graphics = createGraphicsSettings();
// Let the browser paint and enable Settings before evaluating the 3D game.
requestAnimationFrame(() => requestAnimationFrame(() => {
  void import('./game.ts')
    .then(({ optionsFromUrl, startGame }) => startGame(
      document.querySelector<HTMLCanvasElement>('#scene')!, hud, optionsFromUrl(SERVER_URL), graphics,
    ))
    .catch((err: unknown) => {
      console.error(err);
      hud.setError(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
    });
}));

async function checkServer(): Promise<void> {
  const el = $('server-status');
  try {
    const res = await fetch(`${SERVER_URL}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const health = (await res.json()) as HealthResponse;
    const { contentHash } = await import('@nearshore/content');
    const mismatch =
      health.protocolVersion !== PROTOCOL_VERSION || health.contentHash !== contentHash;
    el.textContent = mismatch
      ? `${health.environment}, version mismatch (refresh)`
      : `${health.environment}, online`;
    el.dataset.state = mismatch ? 'warn' : 'ok';
  } catch {
    el.textContent = 'offline';
    el.dataset.state = 'error';
  }
}

void checkServer();
