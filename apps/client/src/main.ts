import './style.css';
import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { contentHash } from '@nearshore/content';
import { applyPaletteToCss, palette } from './theme/palette.ts';
import { createScene } from './scene.ts';

const SERVER_URL = import.meta.env.VITE_SERVER_URL ?? 'http://localhost:8787';

applyPaletteToCss(palette);
createScene(document.querySelector<HTMLCanvasElement>('#scene')!);

const $ = (id: string) => document.getElementById(id)!;
$('protocol-version').textContent = `v${PROTOCOL_VERSION}`;
$('content-hash').textContent = contentHash;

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
