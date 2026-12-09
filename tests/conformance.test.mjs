import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("manifest is valid JSON with required fields", async () => {
  const m = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(m.networks) && m.networks.length > 0);
  const n = m.networks[0];
  assert.equal(n.name, "trust_broker");
  assert.equal(n.front_man, "broker");
  assert.ok(n.hocon);
  assert.ok(m.llm_router && m.llm_router.base_url);
  assert.ok(m.peer_policy);
  assert.ok(m.actions && m.actions.module && m.actions.bridge);
});

test("network is valid JSON with front agent and tools", async () => {
  const n = JSON.parse(await readFile(new URL("../trust_broker.network.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(n.tools) && n.tools.length >= 2);
  const names = n.tools.map(t => t.name);
  assert.ok(names.includes("broker"));
  assert.ok(names.includes("verifier"));
  assert.ok(n.metadata && n.metadata.description);
});

test("verifier checks module exports runChecks", async () => {
  const mod = await import("../verifier/checks.js");
  assert.equal(typeof mod.runChecks, "function");
});

test("runChecks rejects invalid URL gracefully", async () => {
  const { runChecks } = await import("../verifier/checks.js");
  const r = await runChecks("not-a-url");
  assert.ok(Array.isArray(r.checks));
  assert.ok(r.checks.length > 0);
});
