import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { applyPaletteToCss, palette } from './theme/palette.ts';
import { createHud } from './hud/hud.ts';
import { createGraphicsSettings } from './hud/graphics-settings.ts';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || window.location.origin;

applyPaletteToCss(palette);
// Styles and palette are in: show the page (index.html hides it until now).
document.documentElement.dataset.ready = '';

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
  const { contentHash } = await import('@nearshore/content');
  const build = `protocol v${PROTOCOL_VERSION} · content ${contentHash}`;
  el.title = build;
  try {
    const res = await fetch(`${SERVER_URL}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const health = (await res.json()) as HealthResponse;
    const mismatch =
      health.protocolVersion !== PROTOCOL_VERSION || health.contentHash !== contentHash;
    el.textContent = mismatch ? `${health.environment} server · outdated, refresh` : `${health.environment} server`;
    el.title = `${build}\nserver: protocol v${health.protocolVersion} · content ${health.contentHash}`;
    el.dataset.state = mismatch ? 'warn' : 'ok';
  } catch {
    el.textContent = 'Offline';
    el.dataset.state = 'error';
  }
}

void checkServer();
