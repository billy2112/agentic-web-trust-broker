# Agentic Web Trust Broker

An open agentic website that acts as neutral trust/discovery infrastructure for the open agentic web: verify a site's conformance, read community attestations, and compute a trust score before delegating to it.

## Run locally

```bash
node scripts/serve_site.mjs . --port 8080
```

Open http://127.0.0.1:8080/. Optional backend for shared attestations:

```bash
node worker/dev-server.mjs   # http://localhost:8787
```

Then set the backend URL in the page (or via the agent) to http://localhost:8787.

## Tests

```bash
node --test "tests/*.test.mjs"
node scripts/build_network.mjs trust_broker.hocon --manifest agent-manifest.json --check
```

## Default AI (publisher-funded)

The site offers a rate-limited default router (10 requests/day per IP) so visitors can try it without a key. The proxy uses an OpenRouter key stored server-side.

- Local dev: `set OPENROUTER_API_KEY=sk-or-... && node worker/dev-server.mjs`
- Production: store the key as a Cloudflare secret (`wrangler secret put OPENROUTER_API_KEY`) and deploy the worker. Set `llm_router.base_url` in `agent-manifest.json` to your deployed worker URL + `/api`.

Frontend: publish this folder to GitHub Pages (or any static host with CORS on public files). Backend: deploy worker/ to Cloudflare Workers with a D1 database (apply worker/schema.sql), update wrangler.toml database_id, then set the backend URL in the UI.

## Conformance

The site publishes agent-manifest.json, trust_broker.network.json, links.json, and the runtime under runtime/. It passes all 26 deterministic conformance checks (run against the deployed URL).
