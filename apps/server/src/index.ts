import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { contentHash } from '@nearshore/content';

export { MatchDO } from './match-do.ts';

/**
 * Edge Worker (§7.2): health check and, outside staging/prod, open dev routes
 * into named matches. Auth, rate limits, tickets and the Matchmaker come next
 * in Phase 4.
 */
export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

    if (request.method === 'GET' && url.pathname === '/health') {
      const body: HealthResponse = {
        ok: true,
        service: 'nearshore-server',
        environment: env.ENVIRONMENT,
        protocolVersion: PROTOCOL_VERSION,
        contentHash,
        time: Date.now(),
      };
      return json(body);
    }

    // Dev-only (no auth or matchmaking yet): join a named match, e.g. /match/test/ws.
    const join = url.pathname.match(/^\/match\/([\w-]{1,64})\/ws$/);
    if (join && env.ENVIRONMENT !== 'prod' && env.ENVIRONMENT !== 'staging') {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ ok: false, error: 'expected_websocket' }, 426);
      return env.MATCH.get(env.MATCH.idFromName(join[1]!)).fetch(request);
    }

    // Dev-only: confirms the Match Durable Object binding works end to end.
    const smoke = url.pathname.match(/^\/dev\/match\/([\w-]{1,64})$/);
    if (smoke && env.ENVIRONMENT !== 'prod' && env.ENVIRONMENT !== 'staging') {
      const stub = env.MATCH.get(env.MATCH.idFromName(smoke[1]!));
      return withCors(await stub.fetch(request));
    }

    return json({ ok: false, error: 'not_found' }, 404);
  },
} satisfies ExportedHandler<Env>;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(corsHeaders)) out.headers.set(k, v);
  return out;
}
