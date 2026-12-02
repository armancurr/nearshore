import './style.css';
import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { contentHash } from '@nearshore/content';
import { applyPaletteToCss, palette } from './theme/palette.ts';
import { createHud } from './hud/hud.ts';
import { optionsFromUrl, startGame } from './game.ts';

/**
 * Unset: the local wrangler dev server. Empty: the page's own origin (prod,
 * where the Worker serves the client too).
 */
const SERVER_URL =
  import.meta.env.VITE_SERVER_URL === undefined
    ? 'http://localhost:8787'
    : import.meta.env.VITE_SERVER_URL || window.location.origin;

applyPaletteToCss(palette);

const $ = (id: string) => document.getElementById(id)!;
$('protocol-version').textContent = `v${PROTOCOL_VERSION}`;
$('content-hash').textContent = contentHash;

const hud = createHud();
startGame(document.querySelector<HTMLCanvasElement>('#scene')!, hud, optionsFromUrl(SERVER_URL)).catch(
  (err: unknown) => {
    console.error(err);
    hud.setError(`Failed to start: ${err instanceof Error ? err.message : String(err)}`);
  },
);

async function checkServer(): Promise<void> {
  const el = $('server-status');
  try {
    const res = await fetch(`${SERVER_URL}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const health = (await res.json()) as HealthResponse;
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
