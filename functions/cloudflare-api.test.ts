import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { handleApiRequest as rawHandleApiRequest } from "./api/[[path]].ts";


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
    providers: { openrouter: false, geminiChat: false, groqChat: false, groqTranscription: false },
    model: "openrouter/free",
    fallbackCount: 4,
  });
});

test("health reports Groq as a chat provider when its key and explicit model are configured", async () => {
  const response = await handleApiRequest(request("/api/healthz"), {
    GROQ_API_KEY: "test-groq-key",
    GROQ_MODEL: "test-groq-model",
  });
  assert.equal(response.status, 200);
  const payload = await response.json() as {
    aiConfigured: boolean;
    capabilities: { chat: boolean; transcription: boolean; serverSpeech: boolean };
    providers: { openrouter: boolean; geminiChat: boolean; groqChat: boolean; groqTranscription: boolean };
    model: string;
  };
  assert.equal(payload.aiConfigured, true);
  assert.deepEqual(payload.capabilities, { chat: true, transcription: true, serverSpeech: false });
  assert.deepEqual(payload.providers, {
    openrouter: false,
    geminiChat: false,
    groqChat: true,
    groqTranscription: true,
  });
  assert.equal(payload.model, "test-groq-model");
});

test("health treats whitespace-only secrets as missing", async () => {
  const response = await handleApiRequest(request("/api/healthz"), {
    OPENROUTER_API_KEY: "   ",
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
    { OPENROUTER_API_KEY: "test-secret" },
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
    { OPENROUTER_API_KEY: "  test-secret  " },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.equal(sentBody?.model, "openrouter/free");
  assert.equal(sentBody?.stream, true);
  const messages = sentBody?.messages as Array<{ role: string; content: string }>;
  assert.equal(messages[1]?.content, "হ্যালো");

  const streamText = await response.text();
  assert.match(streamText, /data: {"content":"হ্যালো"}/);
  assert.match(streamText, /data: \[DONE\]/);
  assert.equal(streamText.includes("test-secret"), false);
});


test("chat falls back from OpenRouter 429 to Gemini streaming", async () => {
  const attemptedModels: string[] = [];
  let geminiCalled = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "openrouter.ai") {
      attemptedModels.push(JSON.parse(String(init?.body)).model);
      return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 });
    }
    if (url.hostname === "generativelanguage.googleapis.com") {
      geminiCalled = true;
      return new Response(
        'data: {"candidates":[{"content":{"parts":[{"text":"Gemini fallback"}]}}]}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    }
    throw new Error("Unexpected provider host: " + url.hostname);
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { OPENROUTER_API_KEY: "test-openrouter-key", GEMINI_API_KEY: "test-gemini-key" },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Gemini fallback/);
  assert.equal(attemptedModels.length, 5);
  assert.equal(geminiCalled, true);
});

test("chat falls back from Gemini 429 to Groq streaming", async () => {
  let groqCalled = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "generativelanguage.googleapis.com") {
      return new Response(JSON.stringify({ error: { message: "Gemini quota exceeded" } }), { status: 429 });
    }
    if (url.hostname === "api.groq.com") {
      groqCalled = true;
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-groq-key");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "test-groq-model");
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
    { GEMINI_API_KEY: "test-gemini-key", GROQ_API_KEY: "test-groq-key", GROQ_MODEL: "test-groq-model" },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Groq fallback/);
  assert.equal(groqCalled, true);
});

test("chat works with Gemini only when OpenRouter is not configured", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.equal(new URL(String(input)).hostname, "generativelanguage.googleapis.com");
    return new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"Gemini only"}]}}]}\n\n',
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  }) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { GEMINI_API_KEY: "test-gemini-key" },
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Gemini only/);
});

test("chat converts provider rate limits into a clear 429 response", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "provider details must not leak" }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  const response = await handleApiRequest(
    request("/api/assistant/chat", "POST", { message: "হ্যালো" }),
    { OPENROUTER_API_KEY: "test-secret" },
  );
  assert.equal(response.status, 429);
  const payload = await response.json() as { code: string; error: string };
  assert.equal(payload.code, "AI_PROVIDER_RATE_LIMIT");
  assert.equal(payload.error.includes("provider details"), false);
});
