import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { handleApiRequest as rawHandleApiRequest } from "./api/[[path]].ts";
import { handleCapabilityRequest as handleCatalogCapabilityRequest } from "./api/capabilitiesWithCatalog.ts";


const TEST_OWNER_TOKEN = "a".repeat(43);

async function handleApiRequest(request: Request, env: Parameters<typeof rawHandleApiRequest>[1]) {
  const headers = new Headers(request.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${TEST_OWNER_TOKEN}`);
  }
  return rawHandleApiRequest(
    new Request(request, { headers }),
    { ...env, BADBOY_OWNER_TOKEN: env.BADBOY_OWNER_TOKEN ?? TEST_OWNER_TOKEN },
  );
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function request(path: string, method = "GET", body?: unknown) {
  return new Request(`https://example.test${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("health reports AI unavailable when the secret is missing", async () => {
  const response = await handleApiRequest(request("/api/healthz"), {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: "degraded",
    aiConfigured: false,
    capabilities: { chat: false, transcription: false, serverSpeech: false },
    providers: { geminiChat: false, groqChat: false, groqTranscription: false },
    model: "qwen/qwen3.8-27b",
    fallbackCount: 1,
  });
});

test("health reports Groq as a chat provider when only its key is configured", async () => {
  const response = await handleApiRequest(request("/api/healthz"), {
    GROQ_API_KEY: "test-groq-key",
  });
  assert.equal(response.status, 200);
  const payload = await response.json() as {
    aiConfigured: boolean;
    capabilities: { chat: boolean; transcription: boolean; serverSpeech: boolean };
    providers: { geminiChat: boolean; groqChat: boolean; groqTranscription: boolean };
    model: string;
  };
  assert.equal(payload.aiConfigured, true);
  assert.deepEqual(payload.capabilities, { chat: true, transcription: true, serverSpeech: false });
  assert.deepEqual(payload.providers, {
    geminiChat: false,
    groqChat: true,
    groqTranscription: true,
  });
  assert.equal(payload.model, "qwen/qwen3.8-27b");
});

test("health treats whitespace-only secrets as missing", async () => {
  const response = await handleApiRequest(request("/api/healthz"), {
    GROQ_API_KEY: "   ",
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json() as { aiConfigured: boolean }).aiConfigured, false);
});

test("chat rejects malformed payloads before calling the provider", async () => {
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response("unexpected");
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "   " }),
    { GROQ_API_KEY: "test-groq-secret" },
  );
  assert.equal(response.status, 400);
  assert.equal(called, false);
});

test("chat reports missing provider configuration without exposing secrets", async () => {
  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "বাংলায় উত্তর দাও" }),
    {},
  );
  assert.equal(response.status, 503);
  const payload = await response.json() as { code: string; error: string };
  assert.equal(payload.code, "AI_NOT_CONFIGURED");
  assert.equal(payload.error.includes("test-secret"), false);
});

test("chat forwards a valid request and returns real streamed content in client format", async () => {
  let sentBody: Record<string, unknown> | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      'data: {"choices":[{"delta":{"content":"হ্যালো"}}]}\n\ndata: [DONE]\n\n',
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", {
      message: "হ্যালো",
      personality: "শান্ত",
      developerMode: false,
    }),
    { GROQ_API_KEY: "  test-groq-secret  " },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.equal(sentBody?.model, "qwen/qwen3.8-27b");
  assert.equal(sentBody?.stream, true);
  const messages = sentBody?.messages as Array<{ role: string; content: string }>;
  assert.equal(messages[1]?.content, "হ্যালো");

  const streamText = await response.text();
  assert.match(streamText, /data: {"content":"হ্যালো"}/);
  assert.match(streamText, /data: \[DONE\]/);
  assert.equal(streamText.includes("test-groq-secret"), false);
});


test("chat falls back to the next Groq key when the first is rate limited", async () => {
  const attemptedKeys: string[] = [];
  let geminiCalled = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "api.groq.com") {
      attemptedKeys.push(new Headers(init?.headers).get("Authorization") ?? "");
      if (attemptedKeys.length === 1) {
        return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 });
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"Groq second key"}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    }
    if (url.hostname === "generativelanguage.googleapis.com") {
      geminiCalled = true;
      throw new Error("Gemini must not be consulted by the Groq-only chat route");
    }
    throw new Error("Unexpected provider host: " + url.hostname);
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { GROQ_API_KEY: "test-groq-key-1", GROQ_API_KEY_2: "test-groq-key-2", GEMINI_API_KEY: "test-gemini-key" },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Groq second key/);
  assert.equal(attemptedKeys.length, 2);
  assert.notEqual(attemptedKeys[0], attemptedKeys[1]);
  assert.equal(geminiCalled, false);
});

test("chat uses Groq directly without consulting Gemini", async () => {
  let groqCalled = false;
  let geminiCalled = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      geminiCalled = true;
      return new Response(JSON.stringify({ error: { message: "Gemini quota exceeded" } }), { status: 429 });
    }
    if (url.hostname === "api.groq.com") {
      groqCalled = true;
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-groq-key");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "qwen/qwen3.8-27b");
      assert.equal(body.stream, true);
      return new Response(
        'data: {"choices":[{"delta":{"content":"Groq fallback"}}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    }
    throw new Error("Unexpected provider host: " + url.hostname);
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { GEMINI_API_KEY: "test-gemini-key", GROQ_API_KEY: "test-groq-key" },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Groq fallback/);
  assert.equal(groqCalled, true);
  assert.equal(geminiCalled, false);
});

test("chat returns 503 when only Gemini is configured (Groq-only route)", async () => {
  globalThis.fetch = (async () => {
    throw new Error("No provider must be called without a Groq key");
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { GEMINI_API_KEY: "test-gemini-key" },
  );
  assert.equal(response.status, 503);
  const payload = await response.json() as { code: string };
  assert.equal(payload.code, "AI_NOT_CONFIGURED");
});

test("chat converts provider rate limits into a clear 429 response", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "provider details must not leak" }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { GROQ_API_KEY: "test-groq-secret" },
  );
  assert.equal(response.status, 429);
  const payload = await response.json() as { code: string; error: string };
  assert.equal(payload.code, "AI_PROVIDER_RATE_LIMIT");
  assert.equal(payload.error.includes("provider details"), false);
});

test("capability catalog route lists all 12 categories for the owner", async () => {
  const response = await handleApiRequest(request("/api/capabilities/catalog"), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  const payload = await response.json() as { categories: Array<{ id: string; requiresApproval: boolean }> };
  assert.equal(payload.categories.length, 12);
  assert.equal(payload.categories.filter((category) => category.requiresApproval).length, 9);
});

test("capability catalog route supports CORS preflight and browser reads", async () => {
  const preflight = await rawHandleApiRequest(
    new Request("https://example.test/api/capabilities/catalog", { method: "OPTIONS" }),
    {},
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(preflight.headers.get("Access-Control-Allow-Methods")?.includes("GET"), true);

  const response = await handleApiRequest(request("/api/capabilities/catalog"), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});

test("capability catalog route rejects a missing verified owner identity", async () => {
  const response = await handleCatalogCapabilityRequest(
    request("/api/capabilities/catalog"),
    "/api/capabilities/catalog",
    {},
    "",
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json() as { code: string }).code, "UNAUTHORIZED");
});
