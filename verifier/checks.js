// Deterministic conformance checks for an open agentic website.
// Each check: { id, section, title, status: 'pass'|'warn'|'fail', detail }.

export const CHECKS = [
  { id: 'https', section: '3.2', title: 'HTTPS (or localhost)' },
  { id: 'manifest_exists', section: '3.3', title: 'agent-manifest.json exists' },
  { id: 'manifest_cors', section: '3.3/3.4', title: 'Manifest CORS-readable' },
  { id: 'manifest_fields', section: '3.3', title: 'Manifest has name, front_man, hocon' },
  { id: 'network_exists', section: '3.3', title: 'Network definition exists' },
  { id: 'network_cors', section: '3.3/3.4', title: 'Network CORS-readable' },
  { id: 'network_parse', section: '2', title: 'Network parses as JSON' },
  { id: 'network_validate', section: '3.1', title: 'Network validates (unique names, front agent, tools)' },
  { id: 'agent_descriptions', section: '2.1', title: 'Agents have descriptions' },
  { id: 'agent_instructions', section: '2.1', title: 'Agents have instructions' },
  { id: 'agent_tools_list', section: '2.1', title: 'Agent tools lists are arrays' },
  { id: 'input_schemas', section: '2.1', title: 'Callable agents have input schemas' },
  { id: 'front_agent_real', section: '2.1', title: 'front_man names a real agent' },
  { id: 'no_secrets', section: '4/5', title: 'No credential-shaped strings in public files' },
  { id: 'links_exists', section: '3.3', title: 'links.json exists' },
  { id: 'peer_policy', section: '3.3', title: 'Peer policy present' },
  { id: 'router_metadata', section: '3.3/4', title: 'Top-site LLM router metadata present' },
  { id: 'two_agent_delegation', section: '6', title: 'At least two agents with delegation' },
  { id: 'grounded_capability', section: '6', title: 'At least one grounded capability (MCP or action or tool)' },
  { id: 'liveness', section: '3.2', title: 'Site reachable (HTTP 200)' },
  { id: 'manifest_network_match', section: '3.2', title: 'Manifest network name matches URL tail' },
  { id: 'no_credential_leak', section: '4', title: 'BYOK key not in manifest/network' },
  { id: 'execution_bounds', section: '3.1', title: 'Execution bounds declared (max_steps/max_execution_seconds)' },
  { id: 'unique_agent_names', section: '2.1', title: 'Agent names unique' },
  { id: 'description_present', section: '2.1', title: 'Network metadata description present' },
];

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/,
  /otk_[A-Za-z0-9_]{20,}/,
  /AIza[A-Za-z0-9_-]{30,}/,
  /AKIA[0-9A-Z]{16}/,
];

function isHttpsOrLocal(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') return true;
    return false;
  } catch { return false; }
}

function siteBaseFromNetworkUrl(input) {
  // Per spec: URL whose final path component is network name; preceding path is site base.
  try {
    const u = new URL(input);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length === 0) return u.origin + '/';
    // drop last component as network name
    const base = u.origin + '/' + parts.slice(0, -1).join('/') + (parts.length > 1 ? '/' : '/');
    return base.replace(/\/+$/, '') + '/';
  } catch { return null; }
}

async function fetchText(url) {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  const text = await res.text();
  return { res, text };
}

export async function runChecks(inputUrl) {
  const results = [];
  const push = (id, status, detail) => {
    const c = CHECKS.find(x => x.id === id);
    results.push({ id, section: c.section, title: c.title, status, detail });
  };

  let siteBase = null;
  let networkName = null;
  try {
    const u = new URL(inputUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    networkName = parts.length ? parts[parts.length - 1] : null;
    siteBase = siteBaseFromNetworkUrl(inputUrl);
  } catch {
    push('https', 'fail', 'Invalid URL');
    // fill rest as fail
    for (const c of CHECKS) if (c.id !== 'https') push(c.id, 'fail', 'Invalid URL');
    return { url: inputUrl, siteBase, networkName, checks: results, fetched: {} };
  }

  // https
  push('https', isHttpsOrLocal(inputUrl) ? 'pass' : 'fail', isHttpsOrLocal(inputUrl) ? 'HTTPS or localhost.' : 'Must be HTTPS (or localhost for dev).');

  // liveness
  let manifest = null, manifestText = null, manifestRes = null;
  const manifestUrl = siteBase + 'agent-manifest.json';
  try {
    const r = await fetchText(manifestUrl);
    manifestRes = r.res;
    manifestText = r.text;
    if (r.res.ok) push('liveness', 'pass', `HTTP ${r.res.status} on ${siteBase}`);
    else push('liveness', 'fail', `HTTP ${r.res.status}`);
  } catch (e) {
    push('liveness', 'fail', `Network error: ${e.message}`);
  }

  // manifest exists + cors
  if (manifestRes && manifestRes.ok) {
    push('manifest_exists', 'pass', manifestUrl);
    // cors: if fetch succeeded in cors mode, cors ok
    push('manifest_cors', 'pass', 'CORS readable (fetch succeeded).');
  } else if (manifestRes) {
    push('manifest_exists', manifestRes.status === 404 ? 'fail' : 'warn', `HTTP ${manifestRes.status}`);
    push('manifest_cors', 'warn', 'Could not confirm CORS.');
  } else {
    push('manifest_exists', 'fail', 'No response.');
    push('manifest_cors', 'fail', 'No response.');
  }

  // parse manifest
  if (manifestText) {
    try { manifest = JSON.parse(manifestText); push('manifest_fields', 'pass', 'Parsed manifest.'); }
    catch (e) { push('manifest_fields', 'fail', `JSON parse error: ${e.message}`); }
  } else {
    push('manifest_fields', 'fail', 'No manifest text.');
  }

  // manifest fields
  if (manifest) {
    const nets = Array.isArray(manifest.networks) ? manifest.networks : [];
    const entry = nets.find(n => n.name === networkName);
    const hasFields = nets.length > 0 && nets.every(n => n.name && n.front_man && n.hocon);
    push('manifest_fields', (hasFields ? 'pass' : 'fail'),
      hasFields ? `${nets.length} network(s); exact match for "${networkName}": ${!!entry}.` : 'Missing name/front_man/hocon on a network.');
    // router metadata
    const hasRouter = !!(manifest.llm_router && (manifest.llm_router.base_url || manifest.llm_router.mock));
    push('router_metadata', hasRouter ? 'pass' : 'warn', hasRouter ? 'llm_router present.' : 'No llm_router metadata.');
    // peer policy
    const hasPeer = !!manifest.peer_policy;
    push('peer_policy', hasPeer ? 'pass' : 'warn', hasPeer ? 'peer_policy present.' : 'No peer_policy.');
    // manifest network match (exact)
    push('manifest_network_match', entry ? 'pass' : 'fail', entry ? `Exact match found.` : `No network named "${networkName}" in manifest.`);
  } else {
    push('manifest_fields', 'fail', 'Manifest not parsed.');
    push('router_metadata', 'fail', 'No manifest.');
    push('peer_policy', 'fail', 'No manifest.');
    push('manifest_network_match', 'fail', 'No manifest.');
  }

  // network definition
  let network = null, networkText = null, networkRes = null, hoconPath = null;
  if (manifest) {
    const nets = Array.isArray(manifest.networks) ? manifest.networks : [];
    const entry = nets.find(n => n.name === networkName) || nets[0];
    if (entry && entry.hocon) {
      hoconPath = entry.hocon;
      const netUrl = new URL(hoconPath, manifestUrl).toString();
      try {
        const r = await fetchText(netUrl);
        networkRes = r.res;
        networkText = r.text;
        if (r.res.ok) {
          push('network_exists', 'pass', netUrl);
          push('network_cors', 'pass', 'CORS readable.');
        } else {
          push('network_exists', 'fail', `HTTP ${r.res.status}`);
          push('network_cors', 'warn', 'Could not confirm.');
        }
      } catch (e) {
        push('network_exists', 'fail', `Network error: ${e.message}`);
        push('network_cors', 'fail', `Network error: ${e.message}`);
      }
    } else {
      push('network_exists', 'fail', 'No hocon path in manifest.');
      push('network_cors', 'fail', 'No hocon path.');
    }
  } else {
    push('network_exists', 'fail', 'No manifest.');
    push('network_cors', 'fail', 'No manifest.');
  }

  // parse network
  if (networkText) {
    try { network = JSON.parse(networkText); push('network_parse', 'pass', 'Parsed network JSON.'); }
    catch (e) { push('network_parse', 'fail', `JSON parse error: ${e.message}`); }
  } else {
    push('network_parse', 'fail', 'No network text.');
  }

  // unique agent names + front agent + descriptions etc
  if (network) {
    const tools = Array.isArray(network.tools) ? network.tools : [];
    const names = tools.map(t => t && t.name).filter(Boolean);
    const unique = new Set(names).size === names.length;
    push('unique_agent_names', unique ? 'pass' : 'fail', unique ? `${names.length} unique agents.` : 'Duplicate agent names.');
    // front agent
    let frontMan = null;
    if (manifest) {
      const nets = Array.isArray(manifest.networks) ? manifest.networks : [];
      const entry = nets.find(n => n.name === networkName) || nets[0];
      frontMan = entry ? entry.front_man : null;
    }
    const frontExists = !!frontMan && names.includes(frontMan);
    push('front_agent_real', frontExists ? 'pass' : 'fail', frontExists ? `front_man "${frontMan}" exists.` : `front_man "${frontMan}" not found.`);
    // descriptions
    const allDesc = tools.length > 0 && tools.every(t => t.function && t.function.description);
    push('agent_descriptions', allDesc ? 'pass' : 'warn', allDesc ? 'All agents described.' : 'Some agents missing descriptions.');
    // instructions
    const allInstr = tools.length > 0 && tools.every(t => typeof t.instructions === 'string' && t.instructions.length > 0);
    push('agent_instructions', allInstr ? 'pass' : 'warn', allInstr ? 'All agents have instructions.' : 'Some agents missing instructions.');
    // tools lists arrays
    const listsOk = tools.every(t => Array.isArray(t.tools));
    push('agent_tools_list', listsOk ? 'pass' : 'fail', listsOk ? 'All tools lists are arrays.' : 'A tools list is not an array.');
    // input schemas: callable agents (all) have function.parameters
    const schemasOk = tools.length > 0 && tools.every(t => t.function && t.function.parameters && t.function.parameters.type === 'object');
    push('input_schemas', schemasOk ? 'pass' : 'warn', schemasOk ? 'Input schemas present.' : 'Some agents missing input schemas.');
    // two-agent delegation
    const hasDelegation = tools.some(t => Array.isArray(t.tools) && t.tools.length > 0);
    push('two_agent_delegation', (tools.length >= 2 && hasDelegation) ? 'pass' : 'warn', (tools.length >= 2 && hasDelegation) ? 'Delegation present.' : 'No delegation found.');
    // grounded capability: mcp object, url string, or website_ tools (can't know here) -> check for mcp/external refs
    const hasGrounded = tools.some(t => Array.isArray(t.tools) && t.tools.some(r => (typeof r === 'object' && r && r.url) || (typeof r === 'string' && /^https?:\/\//.test(r))));
    push('grounded_capability', hasGrounded ? 'pass' : 'warn', hasGrounded ? 'External/MCP capability present.' : 'No external capability declared.');
    // execution bounds
    const hasBounds = (typeof network.max_steps === 'number') || (typeof network.max_execution_seconds === 'number') || (network.tools || []).some(t => typeof t.max_steps === 'number');
    push('execution_bounds', hasBounds ? 'pass' : 'warn', hasBounds ? 'Execution bounds declared.' : 'No execution bounds declared.');
    // description present
    const hasDesc = !!(network.metadata && network.metadata.description);
    push('description_present', hasDesc ? 'pass' : 'warn', hasDesc ? 'Metadata description present.' : 'No metadata description.');
    // network validate (structural) - reuse simple checks
    const validateErrors = [];
    if (!unique) validateErrors.push('Duplicate agent names.');
    if (!frontExists) validateErrors.push('Invalid front agent.');
    if (tools.length === 0) validateErrors.push('No agents.');
    push('network_validate', validateErrors.length === 0 ? 'pass' : 'fail', validateErrors.length === 0 ? 'Structural validation passed.' : validateErrors.join(' '));
    // no secrets
    const allText = (manifestText || '') + (networkText || '');
    const secretFound = SECRET_PATTERNS.some(p => p.test(allText));
    push('no_secrets', secretFound ? 'fail' : 'pass', secretFound ? 'Credential-shaped string found in public files.' : 'No credential-shaped strings.');
    push('no_credential_leak', secretFound ? 'fail' : 'pass', secretFound ? 'Possible credential leak.' : 'No leak detected.');
  } else {
    for (const id of ['unique_agent_names','front_agent_real','agent_descriptions','agent_instructions','agent_tools_list','input_schemas','two_agent_delegation','grounded_capability','execution_bounds','description_present','network_validate','no_secrets','no_credential_leak']) {
      push(id, 'fail', 'Network not parsed.');
    }
  }

  // links.json
  const linksUrl = siteBase + 'links.json';
  try {
    const r = await fetch(linksUrl);
    if (r.ok) push('links_exists', 'pass', 'links.json present.');
    else push('links_exists', 'warn', `HTTP ${r.status} (optional but recommended).`);
  } catch (e) {
    push('links_exists', 'warn', `Could not fetch: ${e.message}.`);
  }

  // seed sites not relevant here

  return { url: inputUrl, siteBase, networkName, checks: results, manifest, network };
}
