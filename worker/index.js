// Cloudflare Worker: attestations + scores + publisher-funded LLM proxy for the Trust Broker.
// Endpoints:
//   POST /api/attest
//   GET  /api/attestations?site=
//   GET  /api/score?site=
//   POST /api/chat/completions   (publisher-funded default router, 10 req/day per IP)
// Storage: D1 (binding DB).

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DAILY_LIMIT = 10;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === '/api/attest' && request.method === 'POST') return await handleAttest(request, env, cors);
      if (url.pathname === '/api/attestations' && request.method === 'GET') return await handleList(request, env, cors);
      if (url.pathname === '/api/score' && request.method === 'GET') return await handleScore(request, env, cors);
      if (url.pathname === '/api/chat/completions' && request.method === 'POST') return await handleChat(request, env, cors);
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { ...cors, 'Content-Type': 'application/json' } });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
  },
};

function json(obj, status = 200, cors = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function isHttpsUrl(s) { try { const u = new URL(s); return u.protocol === 'https:'; } catch { return false; } }

async function handleAttest(request, env, cors) {
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'invalid json' }, 400, cors);
  const { siteUrl, verdict, evidence, attestorPubKey, signature, ts } = body;
  if (!isHttpsUrl(siteUrl)) return json({ error: 'siteUrl must be https' }, 400, cors);
  if (verdict !== 'positive' && verdict !== 'negative') return json({ error: 'invalid verdict' }, 400, cors);
  if (!attestorPubKey || !signature) return json({ error: 'missing key/signature' }, 400, cors);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO attestations (id, site_url, verdict, evidence, attestor_pubkey, signature, ts, created_at) VALUES (?,?,?,?,?,?,?,?)'
  ).bind(id, siteUrl, verdict, (evidence || '').slice(0, 2000), JSON.stringify(attestorPubKey), signature, ts || Date.now(), Date.now()).run();
  return json({ ok: true, id }, 201, cors);
}

async function handleList(request, env, cors) {
  const site = new URL(request.url).searchParams.get('site');
  if (!site) return json({ error: 'site required' }, 400, cors);
  const { results } = await env.DB.prepare(
    'SELECT id, verdict, evidence, attestor_pubkey, ts, created_at FROM attestations WHERE site_url = ? ORDER BY created_at DESC LIMIT 200'
  ).bind(site).all();
  const attestations = (results || []).map(r => ({
    id: r.id, verdict: r.verdict, evidence: r.evidence, attestorPubKey: safeParse(r.attestor_pubkey), ts: r.ts, createdAt: r.created_at,
  }));
  const pos = attestations.filter(a => a.verdict === 'positive').length;
  const aggregate = { count: attestations.length, positive: pos, negative: attestations.length - pos };
  return json({ attestations, aggregate }, 200, cors);
}

async function handleScore(request, env, cors) {
  const site = new URL(request.url).searchParams.get('site');
  if (!site) return json({ error: 'site required' }, 400, cors);
  const { results } = await env.DB.prepare('SELECT verdict FROM attestations WHERE site_url = ?').bind(site).all();
  const atts = results || [];
  let attScore = 50;
  if (atts.length) { const pos = atts.filter(a => a.verdict === 'positive').length; attScore = Math.round((pos / atts.length) * 100); }
  return json({ score: attScore, breakdown: { attestations: attScore, attestationCount: atts.length }, computedAt: Date.now() }, 200, cors);
}

async function handleChat(request, env, cors) {
  // publisher-funded default router: 10 req/day per IP, uses server-side OpenRouter key
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  // rate limit
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE ip = ? AND day = ?').bind(ip, day).first();
  const count = row ? row.count : 0;
  if (count >= DAILY_LIMIT) {
    return json({ error: `Daily limit of ${DAILY_LIMIT} requests reached. Use your own key in settings for unlimited access.` }, 429, cors);
  }
  const body = await request.text();
  const key = env.OPENROUTER_API_KEY;
  if (!key) return json({ error: 'Publisher key not configured.' }, 503, cors);
  const upstream = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}`, 'HTTP-Referer': 'https://trust-broker', 'X-Title': 'Trust Broker' },
    body,
  });
  const text = await upstream.text();
  // increment counter on success-ish (count regardless of upstream status? count request)
  await env.DB.prepare('INSERT INTO rate_limits (ip, day, count) VALUES (?,?,1) ON CONFLICT(ip,day) DO UPDATE SET count = count + 1').bind(ip, day).run();
  return new Response(text, { status: upstream.status, headers: { ...cors, 'Content-Type': upstream.headers.get('Content-Type') || 'application/json' } });
}

function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }
