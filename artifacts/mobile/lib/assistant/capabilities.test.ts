import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITY_SOURCE_LABELS,
  buildCapabilityInputs,
  capabilityInputsFor,
  capabilityRequiresApproval,
  createCapabilityClient,
  parseMcpArguments,
  supportsCapabilitiesScreen,
  type CapabilityRecord,
} from "./capabilities";

test("honest source labels: synthesized is never presented as a real MCP", () => {
  assert.equal(CAPABILITY_SOURCE_LABELS.internal, "Internal (Badboy-র নিজস্ব)");
  assert.equal(CAPABILITY_SOURCE_LABELS.connected, "Connected (আসল MCP)");
  assert.equal(CAPABILITY_SOURCE_LABELS.adapter, "Adapter");
  assert.equal(CAPABILITY_SOURCE_LABELS.synthesized, "Synthesized (Badboy-র বানানো সমতুল্য)");
});

test("internal skill discovery and toggle call the owner-scoped endpoints", async () => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const client = createCapabilityClient(async (path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => {
    calls.push({ path, method, body });
    if (method === "GET") {
      return { skills: [{ id: "content_classification", enabled: true, configured: true }] };
    }
    return { skill: { id: "content_classification", enabled: false, configured: true } };
  });
  const skills = await client.listInternalSkills();
  assert.equal(skills[0].id, "content_classification");
  const toggled = await client.toggleInternalSkill("content_classification", false);
  assert.equal(toggled.enabled, false);
  assert.deepEqual(calls, [
    { path: "/capabilities/internal-skills", method: "GET", body: undefined },
    {
      path: "/capabilities/internal-skills/content_classification/toggle",
      method: "POST",
      body: { enabled: false },
    },
  ]);
});

test("internal skill job status client reads owner-scoped queued job results and rejects invalid ids", async () => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  let response: unknown = {
    job: {
      id: "job_123",
      skillId: "browser_control",
      tool: "browser_read",
      args: {},
      status: "completed",
      result: "page text",
      error: null,
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:01.000Z",
    },
  };
  const client = createCapabilityClient(async (path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => {
    calls.push({ path, method, body });
    return response;
  });
  const job = await client.getInternalSkillJob("job_123");
  assert.equal(job.status, "completed");
  assert.equal(job.result, "page text");
  assert.deepEqual(calls, [{ path: "/internal-skills/jobs/job_123", method: "GET", body: undefined }]);
  await assert.rejects(() => client.getInternalSkillJob("../other"), /job id is invalid/);
  response = { job: null };
  await assert.rejects(() => client.getInternalSkillJob("job_123"), /status response is invalid/);
});

test("buildCapabilityInputs enforces per-tool string maxLength metadata", () => {
  const capability: CapabilityRecord = {
    id: "c8",
    name: "Mini Apps (Internal)",
    sourceType: "internal",
    label: "Internal (Badboy-র নিজস্ব)",
    status: "active",
    createdAt: "",
    lastUsedAt: null,
    spec: {
      skillId: "mini_app_development",
      operations: [
        {
          id: "mini_app_create",
          label: "Create mini-app",
          method: "INTERNAL",
          target: "internal:mini_app_development/mini_app_create",
          requiresApproval: false,
          sideEffecting: false,
          inputs: [
            { name: "name", type: "string", required: true, maxLength: 60 },
            { name: "html", type: "string", required: false, maxLength: 40_000 },
          ],
        },
      ],
    },
  };
  assert.deepEqual(buildCapabilityInputs(capability, { name: "Notes", html: "<h1>ok</h1>" }, "mini_app_create"), {
    name: "Notes", html: "<h1>ok</h1>",
  });
  assert.throws(
    () => buildCapabilityInputs(capability, { name: "Notes", html: "x".repeat(40_001) }, "mini_app_create"),
    /html সর্বোচ্চ 40000 অক্ষরের/,
  );
});

test("internal capability approval follows the server-computed operation flags", () => {
  const internal: CapabilityRecord = {
    id: "i1",
    name: "File Management (Internal)",
    sourceType: "internal",
    label: "Internal (Badboy-র নিজস্ব)",
    status: "active",
    createdAt: "",
    lastUsedAt: null,
    spec: {
      skillId: "file_management",
      requiresApproval: true,
      operations: [
        {
          id: "list_files",
          label: "List workspace files",
          method: "INTERNAL",
          target: "internal:file_management/list_files",
          requiresApproval: true,
          sideEffecting: false,
          inputs: [],
        },
        {
          id: "write",
          label: "Write workspace file",
          method: "INTERNAL",
          target: "internal:file_management/write",
          requiresApproval: true,
          sideEffecting: true,
          inputs: [
            { name: "path", type: "string", required: true },
            { name: "content", type: "string", required: true },
          ],
        },
      ],
    },
  };
  assert.equal(capabilityRequiresApproval(internal, "write"), true);
  assert.equal(capabilityRequiresApproval(internal, "list_files"), true);
  assert.equal(capabilityRequiresApproval(internal, "missing"), true);
  assert.equal(capabilityRequiresApproval(internal), true);

  const readOnly: CapabilityRecord = {
    ...internal,
    id: "i2",
    name: "Content Classification (Internal)",
    spec: {
      skillId: "content_classification",
      requiresApproval: false,
      operations: [
        {
          id: "classify",
          label: "Classify text",
          method: "INTERNAL",
          target: "internal:content_classification/classify",
          requiresApproval: false,
          sideEffecting: false,
          inputs: [{ name: "text", type: "string", required: true }],
        },
      ],
    },
  };
  assert.equal(capabilityRequiresApproval(readOnly, "classify"), false);
  assert.equal(capabilityRequiresApproval(readOnly, "other"), true);
  assert.equal(capabilityRequiresApproval(readOnly), false);
  // Missing approval metadata on a non-read-only internal capability fails closed.
  assert.equal(capabilityRequiresApproval({
    ...internal,
    spec: { skillId: "file_management", operations: [] },
  }), true);
  assert.deepEqual(buildCapabilityInputs(internal, { path: "notes/a.md", content: "hello" }, "write"), {
    path: "notes/a.md",
    content: "hello",
  });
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
    if (path === "/capabilities/catalog") {
      return { categories: [{ id: "file_management", name: "File Management" }] };
    }
    if (method === "GET") return { capabilities: [] };
    if (path.endsWith("/intent")) return { sourceType: "synthesized", label: "Synthesized (Badboy-র বানানো সমতুল্য)", capability: { id: "c1" } };
    return { ok: true };
  });
  await client.list();
  const catalog = await client.listCatalog();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, "file_management");
  const resolved = await client.resolveIntent("Acme MCP কানেক্ট করে কাজ করো");
  assert.equal(resolved.sourceType, "synthesized");
  await client.run("c1", { url: "https://example.com" }, false);
  await client.remove("c1");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "GET /capabilities",
    "GET /capabilities/catalog",
    "POST /capabilities/intent",
    "POST /capabilities/c1/run",
    "DELETE /capabilities/c1",
  ]);
  assert.equal(calls[3].body?.approved, false);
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

test("connected MCP capabilities always require Owner approval in the app", () => {
  const connected: CapabilityRecord = {
    id: "c3", name: "GitHub MCP", sourceType: "connected", label: "Connected (আসল MCP)", status: "active",
    createdAt: "", lastUsedAt: null,
    spec: { endpoint: "https://mcp.example.com/rpc", tools: [{ name: "search" }] },
  };
  assert.equal(capabilityRequiresApproval(connected), true);
});

test("client forwards mcpEndpoint / openApiUrl on intent and mcpTool on run", async () => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const client = createCapabilityClient(async (path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => {
    calls.push({ path, method, body });
    return { ok: true };
  });
  await client.resolveIntent("GitHub MCP কানেক্ট করে issues দেখো", { mcpEndpoint: "https://mcp.example.com/rpc" });
  await client.resolveIntent("Stripe plugin যোগ করে charges দেখো", { openApiUrl: "https://api.example.com/openapi.json" });
  await client.run("c3", {}, true, { mcpTool: "create_issue" });
  await client.run("c3", {}, true, { mcpTool: "create_issue", mcpArguments: { title: "x" } });
  await client.resolveIntent("GitHub MCP কানেক্ট করে issues দেখো", {
    mcpEndpoint: "https://mcp.example.com/rpc",
    authToken: "provider-token-secret",
  });
  await client.run("c3", {}, true, { mcpTool: "create_issue", authToken: "provider-token-secret" });
  await client.run("a1", {}, false, { operation: "get_items" });
  assert.deepEqual(calls[0].body, { text: "GitHub MCP কানেক্ট করে issues দেখো", mcpEndpoint: "https://mcp.example.com/rpc" });
  assert.deepEqual(calls[1].body, { text: "Stripe plugin যোগ করে charges দেখো", openApiUrl: "https://api.example.com/openapi.json" });
  assert.deepEqual(calls[2].body, { inputs: {}, approved: true, mcpTool: "create_issue" });
  assert.deepEqual(calls[3].body, { inputs: {}, approved: true, mcpTool: "create_issue", mcpArguments: { title: "x" } });
  // Per-request provider credential is forwarded only when supplied, never baked into a spec.
  assert.deepEqual(calls[4].body, {
    text: "GitHub MCP কানেক্ট করে issues দেখো",
    mcpEndpoint: "https://mcp.example.com/rpc",
    authToken: "provider-token-secret",
  });
  assert.deepEqual(calls[5].body, { inputs: {}, approved: true, mcpTool: "create_issue", authToken: "provider-token-secret" });
  assert.deepEqual(calls[6].body, { inputs: {}, approved: false, operation: "get_items" });
});

test("MCP argument form parses a JSON object and rejects invalid or oversized input", () => {
  assert.deepEqual(parseMcpArguments(""), {});
  assert.deepEqual(parseMcpArguments("   "), {});
  assert.deepEqual(parseMcpArguments('{"title":"Bug","labels":["a"]}'), { title: "Bug", labels: ["a"] });
  assert.throws(() => parseMcpArguments("{oops"), /বৈধ JSON/);
  assert.throws(() => parseMcpArguments("[]"), /JSON object/);
  assert.throws(() => parseMcpArguments("null"), /JSON object/);
  assert.throws(() => parseMcpArguments(`{"blob":"${"x".repeat(20_000)}"}`), /16/);
});

test("run form converts declared inputs to typed values and rejects invalid ones", () => {
  const capability: CapabilityRecord = {
    id: "c4", name: "Charges", sourceType: "adapter", label: "Adapter", status: "active",
    createdAt: "", lastUsedAt: null,
    spec: {
      inputs: [
        { name: "url", type: "string", required: true },
        { name: "limit", type: "number", required: false },
        { name: "verbose", type: "boolean", required: false },
      ],
    },
  };
  assert.deepEqual(buildCapabilityInputs(capability, { url: "https://example.com", limit: "5", verbose: "" }), { url: "https://example.com", limit: 5 });
  assert.deepEqual(buildCapabilityInputs(capability, { url: "https://example.com", verbose: "true" }), { url: "https://example.com", verbose: true });
  assert.throws(() => buildCapabilityInputs(capability, { url: "" }), /url আবশ্যক/);
  assert.throws(() => buildCapabilityInputs(capability, { url: "https://example.com", limit: "abc" }), /limit একটি সংখ্যা/);
  assert.throws(() => buildCapabilityInputs(capability, { url: "https://example.com", verbose: "maybe" }), /verbose true/);
});

test("adapter approval and typed inputs follow the selected OpenAPI operation only", () => {
  const adapter: CapabilityRecord = {
    id: "a1", name: "Items adapter", sourceType: "adapter", label: "Adapter", status: "active",
    createdAt: "", lastUsedAt: null,
    spec: {
      inputs: [],
      steps: [],
      operations: [
        {
          id: "get_items", label: "GET /items", method: "GET", target: "https://api.example.com/items",
          inputs: [{ name: "limit", type: "number", required: false }],
          steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://api.example.com/items?limit={{limit}}", method: "GET" } }],
        },
        {
          id: "delete_item", label: "DELETE /items/{id}", method: "DELETE", target: "https://api.example.com/items/{{id}}",
          inputs: [{ name: "id", type: "string", required: true }],
          steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://api.example.com/items/{{id}}", method: "DELETE" } }],
        },
      ],
    },
  };
  assert.equal(capabilityRequiresApproval(adapter, "get_items"), false);
  assert.equal(capabilityRequiresApproval(adapter, "delete_item"), true);
  // Unknown or missing selection is never treated as a safe read.
  assert.equal(capabilityRequiresApproval(adapter, "unknown"), true);
  assert.equal(capabilityRequiresApproval(adapter), true);

  assert.deepEqual(capabilityInputsFor(adapter, "get_items").map((input) => input.name), ["limit"]);
  assert.deepEqual(capabilityInputsFor(adapter, "delete_item").map((input) => input.name), ["id"]);
  assert.deepEqual(capabilityInputsFor(adapter, "missing"), []);
  assert.deepEqual(buildCapabilityInputs(adapter, { limit: "5" }, "get_items"), { limit: 5 });
  assert.deepEqual(buildCapabilityInputs(adapter, { id: "42" }, "delete_item"), { id: "42" });
  assert.throws(() => buildCapabilityInputs(adapter, { limit: "5" }, "unknown"), /অপারেশন/);
  assert.throws(() => buildCapabilityInputs(adapter, { limit: "5" }), /অপারেশন/);
  assert.throws(() => buildCapabilityInputs(adapter, { id: "" }, "delete_item"), /id আবশ্যক/);

  // A legacy flat spec (no operations) keeps its previous behaviour.
  const legacy: CapabilityRecord = {
    ...adapter,
    spec: {
      inputs: [{ name: "verbose", type: "boolean", required: false }],
      steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://api.example.com/items", method: "GET" } }],
    },
  };
  assert.equal(capabilityRequiresApproval(legacy), false);
  assert.deepEqual(buildCapabilityInputs(legacy, { verbose: "true" }), { verbose: true });
});

test("int64 inputs reject unsafe whole numbers instead of silently rounding them", () => {
  const capability: CapabilityRecord = {
    id: "a2", name: "Ledger", sourceType: "adapter", label: "Adapter", status: "active",
    createdAt: "", lastUsedAt: null,
    spec: {
      inputs: [],
      steps: [],
      operations: [
        {
          id: "post_entries", label: "POST /entries", method: "POST", target: "https://api.example.com/entries",
          inputs: [
            { name: "item_id", type: "number", required: true, format: "int64" },
            { name: "quantity", type: "number", required: true, format: "int32" },
          ],
          steps: [{ tool: "guarded_http_fetch", args: { urlTemplate: "https://api.example.com/entries", method: "POST" } }],
        },
      ],
    },
  };
  assert.deepEqual(buildCapabilityInputs(capability, { item_id: "9007199254740991", quantity: "3" }, "post_entries"), {
    item_id: 9007199254740991, quantity: 3,
  });
  assert.throws(
    () => buildCapabilityInputs(capability, { item_id: "9007199254740993", quantity: "3" }, "post_entries"),
    /item_id নিরাপদ পূর্ণসংখ্যা/,
  );
  assert.throws(
    () => buildCapabilityInputs(capability, { item_id: "1.5", quantity: "3" }, "post_entries"),
    /item_id নিরাপদ পূর্ণসংখ্যা/,
  );
});
