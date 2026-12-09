import { runChecks } from './verifier/checks.js';

const SEED_SITES = [
  { name: 'Doorframe (conformance checker)', url: 'https://didrod205.github.io/doorframe/doorframe_desk', description: 'Checks agentic sites against the MVP spec.' },
  { name: 'Guesthouse example', url: 'https://cdn.jsdelivr.net/gh/cognizant-ai-labs/agentic-web@main/examples/guesthouse_agentified/guesthouse_desk', description: 'Reference example from the spec repo.' },
  { name: 'Otari playground', url: 'https://otari.ai', description: 'Mozilla Otari inference playground.' },
  { name: 'Cognizant AI Lab', url: 'https://www.cognizant.com', description: 'Challenge sponsor.' },
];

const BACKEND_DEFAULT = '';

class TrustBrokerPage {
  constructor() {
    this.state = {
      seedSites: SEED_SITES,
      selectedUrl: '',
      lastReport: null,
      reportCache: new Map(),
      focusedCheck: null,
      attestations: new Map(),
      backendUrl: localStorage.getItem('tb_backend_url') || BACKEND_DEFAULT,
      attestorKey: null,
    };
    this._initKey();
  }

  async _initKey() {
    // browser-generated attestor keypair (WebCrypto) for signing attestations
    const stored = localStorage.getItem('tb_attestor_priv');
    if (stored) {
      try {
        const jwk = JSON.parse(stored);
        this.state.attestorKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
        return;
      } catch (e) { /* regenerate */ }
    }
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem('tb_attestor_priv', JSON.stringify(privJwk));
    this.state.attestorKey = kp.privateKey;
    // store pubkey too
    const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    localStorage.setItem('tb_attestor_pub', JSON.stringify(pubJwk));
  }

  async _pubKeyJwk() {
    const s = localStorage.getItem('tb_attestor_pub');
    return s ? JSON.parse(s) : null;
  }

  getState() {
    const att = {};
    for (const [k, v] of this.state.attestations) att[k] = v;
    return {
      seedSites: this.state.seedSites,
      selectedUrl: this.state.selectedUrl,
      lastReport: this.state.lastReport,
      focusedCheck: this.state.focusedCheck,
      attestations: att,
      backendUrl: this.state.backendUrl,
    };
  }

  catalogIds() { return this.state.seedSites.map(s => s.url); }

  async runConformanceCheck(url) {
    if (!url || typeof url !== 'string') return { ok: false, reason: 'URL required.' };
    try { new URL(url); } catch { return { ok: false, reason: 'Invalid URL.' }; }
    this.state.selectedUrl = url;
    const report = await runChecks(url);
    this.state.lastReport = report;
    this.state.reportCache.set(url, report);
    return { ok: true, report };
  }

  getLastReport() { return this.state.lastReport; }

  focusCheck(checkId) {
    this.state.focusedCheck = checkId;
    return { ok: true, focusedCheck: checkId };
  }

  listSeedSites() { return this.state.seedSites; }

  setBackendUrl(url) {
    this.state.backendUrl = url || '';
    localStorage.setItem('tb_backend_url', this.state.backendUrl);
    return { ok: true, backendUrl: this.state.backendUrl };
  }

  async submitAttestation({ siteUrl, verdict, evidence }) {
    if (!siteUrl) return { ok: false, reason: 'siteUrl required.' };
    if (verdict !== 'positive' && verdict !== 'negative') return { ok: false, reason: 'verdict must be positive or negative.' };
    const pub = await this._pubKeyJwk();
    const payload = { siteUrl, verdict, evidence: evidence || '', attestorPubKey: pub, ts: Date.now() };
    const data = new TextEncoder().encode(JSON.stringify(payload));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.state.attestorKey, data);
    const signature = btoa(String.fromCharCode(...new Uint8Array(sig)));
    const body = { ...payload, signature };
    const backend = this.state.backendUrl;
    if (backend) {
      try {
        const res = await fetch(backend.replace(/\/$/, '') + '/api/attest', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, reason: json.error || `HTTP ${res.status}` };
        return { ok: true, result: json };
      } catch (e) {
        // fall through to local cache
      }
    }
    // local cache fallback
    const list = this.state.attestations.get(siteUrl) || [];
    list.push({ ...body, local: true });
    this.state.attestations.set(siteUrl, list);
    return { ok: true, result: { stored: 'local', count: list.length } };
  }

  async getAttestations(siteUrl) {
    const backend = this.state.backendUrl;
    if (backend) {
      try {
        const res = await fetch(backend.replace(/\/$/, '') + '/api/attestations?site=' + encodeURIComponent(siteUrl), { credentials: 'omit' });
        const json = await res.json();
        if (res.ok) {
          this.state.attestations.set(siteUrl, json.attestations || []);
          return { ok: true, attestations: json.attestations || [], aggregate: json.aggregate || null };
        }
      } catch (e) { /* fall through */ }
    }
    const list = this.state.attestations.get(siteUrl) || [];
    return { ok: true, attestations: list, aggregate: null };
  }

  async getScore(siteUrl) {
    const backend = this.state.backendUrl;
    if (backend) {
      try {
        const res = await fetch(backend.replace(/\/$/, '') + '/api/score?site=' + encodeURIComponent(siteUrl), { credentials: 'omit' });
        const json = await res.json();
        if (res.ok) return { ok: true, score: json.score, breakdown: json.breakdown, computedAt: json.computedAt };
      } catch (e) { /* fall through */ }
    }
    // client-side score: verification 60% + attestations 40%
    const report = this.state.reportCache.get(siteUrl) || (this.state.lastReport && this.state.lastReport.url === siteUrl ? this.state.lastReport : null);
    let verScore = 0;
    if (report) {
      const checks = report.checks || [];
      const pass = checks.filter(c => c.status === 'pass').length;
      const warn = checks.filter(c => c.status === 'warn').length;
      verScore = checks.length ? Math.round(((pass + warn * 0.5) / checks.length) * 100) : 0;
    }
    const atts = this.state.attestations.get(siteUrl) || [];
    let attScore = 50;
    if (atts.length) {
      const pos = atts.filter(a => a.verdict === 'positive').length;
      attScore = Math.round((pos / atts.length) * 100);
    }
    const score = Math.round(verScore * 0.6 + attScore * 0.4);
    return { ok: true, score, breakdown: { verification: verScore, attestations: attScore, attestationCount: atts.length }, computedAt: Date.now() };
  }

  async getTrustSummary(siteUrl) {
    const check = await this.runConformanceCheck(siteUrl);
    const att = await this.getAttestations(siteUrl);
    const sc = await this.getScore(siteUrl);
    return { ok: true, siteUrl, report: check.report, attestations: att.attestations, score: sc.score, breakdown: sc.breakdown };
  }
}

export const App = { page: new TrustBrokerPage() };

// Wire UI
function $(id) { return document.getElementById(id); }

function renderReport(report) {
  const el = $('report');
  if (!report || !report.checks) { el.textContent = 'No report.'; return; }
  el.innerHTML = report.checks.map(c => {
    const badge = c.status === 'pass' ? 'pass' : c.status === 'warn' ? 'warn' : 'fail';
    return `<div class="check"><span class="badge ${badge}">${c.status}</span><span><strong>${c.id}</strong> <span style="color:#888">§${c.section}</span> ${c.title} — ${c.detail}</span></div>`;
  }).join('');
}

function renderSeeds() {
  const el = $('seedList');
  el.innerHTML = App.page.state.seedSites.map(s =>
    `<div class="seed" data-url="${s.url}"><strong>${s.name}</strong><br><span class="status">${s.description}</span><br><code style="font-size:.8rem">${s.url}</code></div>`
  ).join('');
  el.querySelectorAll('.seed').forEach(d => {
    d.addEventListener('click', async () => {
      $('targetUrl').value = d.dataset.url;
      await doCheck(d.dataset.url);
    });
  });
}

async function doCheck(url) {
  $('checkStatus').textContent = 'Running checks…';
  $('checkStatus').className = 'status';
  const res = await App.page.runConformanceCheck(url);
  if (!res.ok) { $('checkStatus').textContent = res.reason; $('checkStatus').className = 'status err'; return; }
  $('checkStatus').textContent = `Done: ${res.report.checks.filter(c=>c.status==='pass').length}/${res.report.checks.length} pass.`;
  $('checkStatus').className = 'status ok';
  renderReport(res.report);
  const sc = await App.page.getScore(url);
  $('scoreValue').textContent = sc.score;
  $('scoreBreakdown').textContent = `Verification ${sc.breakdown.verification}, Attestations ${sc.breakdown.attestations} (${sc.breakdown.attestationCount} attestations).`;
  if ($('scoreBar')) $('scoreBar').style.width = sc.score + '%';
  if ($('scoreBar')) $('scoreBar').style.width = sc.score + '%';
}

async function loadAttestations() {
  const site = $('attSite').value.trim();
  if (!site) { $('attStatus').textContent = 'Enter a site URL.'; $('attStatus').className='status err'; return; }
  const res = await App.page.getAttestations(site);
  const el = $('attList');
  if (!res.attestations.length) { el.innerHTML = '<p class="status">No attestations yet.</p>'; return; }
  el.innerHTML = res.attestations.map(a => `<div class="att"><strong>${a.verdict}</strong> — ${a.evidence || '(no evidence)'}<br><span class="status">${new Date(a.ts).toLocaleString()} ${a.local?'(local)':''}</span></div>`).join('');
  $('attStatus').textContent = `${res.attestations.length} attestation(s).`;
  $('attStatus').className = 'status ok';
}

document.addEventListener('DOMContentLoaded', () => {
  renderSeeds();
  $('runCheckBtn').addEventListener('click', () => doCheck($('targetUrl').value.trim()));
  $('downloadReportBtn').addEventListener('click', () => {
    const r = App.page.getLastReport();
    if (!r) { $('checkStatus').textContent = 'Run a check first.'; $('checkStatus').className = 'status err'; return; }
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'trust-report.json'; a.click();
    URL.revokeObjectURL(url);
  });
  $('refreshScoreBtn').addEventListener('click', async () => {
    const url = $('targetUrl').value.trim();
    if (!url) return;
    const sc = await App.page.getScore(url);
    $('scoreValue').textContent = sc.score;
    $('scoreBreakdown').textContent = `Verification ${sc.breakdown.verification}, Attestations ${sc.breakdown.attestations} (${sc.breakdown.attestationCount} attestations).`;
  });
  $('submitAttBtn').addEventListener('click', async () => {
    const siteUrl = $('attSite').value.trim() || $('targetUrl').value.trim();
    const verdict = $('attVerdict').value;
    const evidence = $('attEvidence').value.trim();
    $('attStatus').textContent = 'Submitting…';
    const res = await App.page.submitAttestation({ siteUrl, verdict, evidence });
    if (!res.ok) { $('attStatus').textContent = res.reason; $('attStatus').className='status err'; return; }
    $('attStatus').textContent = 'Attestation submitted.';
    $('attStatus').className = 'status ok';
    await loadAttestations();
  });
  $('loadAttBtn').addEventListener('click', loadAttestations);
  $('cmpBtn').addEventListener('click', async () => {
    const a = $('cmpA').value.trim();
    const b = $('cmpB').value.trim();
    if (!a || !b) { $('cmpStatus').textContent = 'Enter both URLs.'; $('cmpStatus').className = 'status err'; return; }
    $('cmpStatus').textContent = 'Comparing…';
    $('cmpStatus').className = 'status';
    const [ra, rb] = await Promise.all([App.page.runConformanceCheck(a), App.page.runConformanceCheck(b)]);
    const sa = await App.page.getScore(a);
    const sb = await App.page.getScore(b);
    const pa = ra.report.checks.filter(c => c.status === 'pass').length;
    const pb = rb.report.checks.filter(c => c.status === 'pass').length;
    const ta = ra.report.checks.length;
    const tb = rb.report.checks.length;
    $('cmpResult').innerHTML = `
      <table style="width:100%; border-collapse:collapse; font-size:12px;">
        <thead><tr><th style="text-align:left; padding:6px; border-bottom:1px solid #ddd;">Metric</th><th style="padding:6px; border-bottom:1px solid #ddd;">Site A</th><th style="padding:6px; border-bottom:1px solid #ddd;">Site B</th></tr></thead>
        <tbody>
          <tr><td style="padding:6px;">Checks pass</td><td style="padding:6px; text-align:center;">${pa}/${ta}</td><td style="padding:6px; text-align:center;">${pb}/${tb}</td></tr>
          <tr><td style="padding:6px;">Trust score</td><td style="padding:6px; text-align:center; font-weight:700;">${sa.score}</td><td style="padding:6px; text-align:center; font-weight:700;">${sb.score}</td></tr>
          <tr><td style="padding:6px;">Warnings</td><td style="padding:6px; text-align:center;">${ra.report.checks.filter(c=>c.status==='warn').length}</td><td style="padding:6px; text-align:center;">${rb.report.checks.filter(c=>c.status==='warn').length}</td></tr>
          <tr><td style="padding:6px;">Failures</td><td style="padding:6px; text-align:center;">${ra.report.checks.filter(c=>c.status==='fail').length}</td><td style="padding:6px; text-align:center;">${rb.report.checks.filter(c=>c.status==='fail').length}</td></tr>
        </tbody>
      </table>`;
    $('cmpStatus').textContent = 'Comparison done.';
    $('cmpStatus').className = 'status ok';
  });
});
