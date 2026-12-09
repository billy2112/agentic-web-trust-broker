// Local dev server mirroring the Worker API for testing. Run: node worker/dev-server.mjs
// Set OPENROUTER_API_KEY env var to enable the publisher-funded default router.
import http from 'node:http';
import { URL } from 'node:url';

const store = [];
const rateLimits = new Map();
const DAILY_LIMIT = 10;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
};

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const readBody = () => new Promise((resolve) => { let b=''; req.on('data',c=>b+=c); req.on('end',()=>resolve(b)); });

  if (url.pathname === '/api/attest' && req.method === 'POST') {
    const body = await readBody();
    try {
      const b = JSON.parse(body);
      if (!/^https:/.test(b.siteUrl)) { res.statusCode=400; res.end(JSON.stringify({error:'siteUrl must be https'})); return; }
      if (b.verdict !== 'positive' && b.verdict !== 'negative') { res.statusCode=400; res.end(JSON.stringify({error:'invalid verdict'})); return; }
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
      store.push({ id, ...b, created_at: Date.now() });
      res.statusCode = 201; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ ok: true, id }));
    } catch (e) { res.statusCode=400; res.end(JSON.stringify({error:e.message})); }
    return;
  }
  if (url.pathname === '/api/attestations' && req.method === 'GET') {
    const site = url.searchParams.get('site');
    const atts = store.filter(a => a.siteUrl === site).map(a => ({ id:a.id, verdict:a.verdict, evidence:a.evidence, attestorPubKey:a.attestorPubKey, ts:a.ts, createdAt:a.created_at }));
    const pos = atts.filter(a=>a.verdict==='positive').length;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ attestations: atts, aggregate: { count: atts.length, positive: pos, negative: atts.length-pos } }));
    return;
  }
  if (url.pathname === '/api/score' && req.method === 'GET') {
    const site = url.searchParams.get('site');
    const atts = store.filter(a => a.siteUrl === site);
    let attScore = 50;
    if (atts.length) { const pos = atts.filter(a=>a.verdict==='positive').length; attScore = Math.round((pos/atts.length)*100); }
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ score: attScore, breakdown: { attestations: attScore, attestationCount: atts.length }, computedAt: Date.now() }));
    return;
  }
  if (url.pathname === '/api/chat/completions' && req.method === 'POST') {
    const ip = req.socket.remoteAddress || 'unknown';
    const day = new Date().toISOString().slice(0,10);
    const key = ip + '|' + day;
    const count = rateLimits.get(key) || 0;
    if (count >= DAILY_LIMIT) {
      res.statusCode = 429; res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({ error: `Daily limit of ${DAILY_LIMIT} requests reached. Use your own key in settings.` }));
      return;
    }
    const body = await readBody();
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) { res.statusCode = 503; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ error: 'Publisher key not configured. Set OPENROUTER_API_KEY.' })); return; }
    try {
      const upstream = await fetch(OPENROUTER_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}`, 'HTTP-Referer': 'http://localhost:8787', 'X-Title': 'Trust Broker Dev' }, body });
      const text = await upstream.text();
      rateLimits.set(key, count + 1);
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', upstream.headers.get('Content-Type') || 'application/json');
      res.end(text);
    } catch (e) {
      res.statusCode = 502; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }
  res.statusCode = 404; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ error: 'not found' }));
});

server.listen(8787, () => console.log('Trust Broker dev backend on http://localhost:8787 (default router enabled if OPENROUTER_API_KEY set)'));
