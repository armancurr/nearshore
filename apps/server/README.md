# @nearshore/server

Cloudflare Worker (edge gateway) + Durable Objects (one `MatchDO` per match).

```sh
pnpm dev          # wrangler dev on :8787 (dev env)
pnpm deploy:dev   # deploy nearshore-server-dev
pnpm cf-typegen   # regenerate worker-configuration.d.ts after editing wrangler.jsonc
```

Endpoints (Phase 0):

- `GET /health` – service status, protocol version, content hash
- `GET /dev/match/:id` – dev-only Durable Object smoke test (storage auto-deletes after 60 s)
