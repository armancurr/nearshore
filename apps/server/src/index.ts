import { PROTOCOL_VERSION, type HealthResponse } from '@nearshore/shared';
import { contentHash } from '@nearshore/content';

export { MatchDO } from './match-do.ts';

/**
 * Edge Worker (§7.2). Phase 0: health check plus a dev-only Durable Object
 * smoke test. Auth, rate limits and matchmaking routing arrive in Phase 4.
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
