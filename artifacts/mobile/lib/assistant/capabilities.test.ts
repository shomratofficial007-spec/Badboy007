import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITY_SOURCE_LABELS,
  capabilityRequiresApproval,
  createCapabilityClient,
  supportsCapabilitiesScreen,
  type CapabilityRecord,
} from "./capabilities";

test("honest source labels: synthesized is never presented as a real MCP", () => {
  assert.equal(CAPABILITY_SOURCE_LABELS.connected, "Connected (আসল MCP)");
  assert.equal(CAPABILITY_SOURCE_LABELS.adapter, "Adapter");
  assert.equal(CAPABILITY_SOURCE_LABELS.synthesized, "Synthesized (Badboy-র বানানো সমতুল্য)");
});

test("approval detection mirrors the server rule (non-GET fetch steps)", () => {
  const base: CapabilityRecord = {
    id: "1", name: "x", sourceType: "adapter", label: "Adapter", status: "active",
    createdAt: "", lastUsedAt: null,
    spec: { steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://example.com" } }] },
  };
  assert.equal(capabilityRequiresApproval(base), false);
  assert.equal(capabilityRequiresApproval({
    ...base,
    spec: { steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://example.com", method: "POST" } }] },
  }), true);
});

test("client calls the owner-scoped capability endpoints", async () => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const client = createCapabilityClient(async (path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => {
    calls.push({ path, method, body });
    if (method === "GET") return { capabilities: [] };
    if (path.endsWith("/intent")) return { sourceType: "synthesized", label: "Synthesized (Badboy-র বানানো সমতুল্য)", capability: { id: "c1" } };
    return { ok: true };
  });
  await client.list();
  const resolved = await client.resolveIntent("Acme MCP কানেক্ট করে কাজ করো");
  assert.equal(resolved.sourceType, "synthesized");
  await client.run("c1", { url: "https://example.com" }, false);
  await client.remove("c1");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "GET /capabilities",
    "POST /capabilities/intent",
    "POST /capabilities/c1/run",
    "DELETE /capabilities/c1",
  ]);
  assert.equal(calls[2].body?.approved, false);
});

test("Android gate: API 24+ supported, older Android gets the fallback", () => {
  assert.equal(supportsCapabilitiesScreen("android", 24), true);
  assert.equal(supportsCapabilitiesScreen("android", 34), true);
  assert.equal(supportsCapabilitiesScreen("android", 23), false);
  assert.equal(supportsCapabilitiesScreen("ios", 0), true);
  // Platform.Version on Android is Build.VERSION.SDK_INT (number), but be
  // strict about string/unknown values rather than assuming support.
  assert.equal(supportsCapabilitiesScreen("android", "24"), true);
  assert.equal(supportsCapabilitiesScreen("android", "23"), false);
  assert.equal(supportsCapabilitiesScreen("android", undefined), false);
  assert.equal(supportsCapabilitiesScreen("android", "unknown"), false);
});
