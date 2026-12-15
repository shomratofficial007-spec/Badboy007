import assert from "node:assert/strict";
import { fetchChatWithProviderFallbacks } from "../functions/api/[[path]].ts";

const messages = [
  { role: "system" as const, content: "Be concise." },
  { role: "user" as const, content: "Hello." },
];

const originalFetch = globalThis.fetch;

async function withFetch(
  mock: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>,
): Promise<void> {
  globalThis.fetch = mock as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const groqSse = (text: string) => new Response(
  `data: {"choices":[{"delta":{"content":"${text}"}}]}\n\ndata: [DONE]\n\n`,
  { status: 200, headers: { "Content-Type": "text/event-stream" } },
);

async function run(): Promise<void> {
  // Groq-only route (Owner decision, 2026-12-14): only the three server
  // Groq keys are tried, in rotated order. OpenRouter/Gemini env keys must
  // never be consulted by this function anymore.
  await withFetch(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === "api.groq.com") {
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-groq-key");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "qwen/qwen3.8-27b");
      assert.equal(body.stream, true);
      return groqSse("Groq direct");
    }
    throw new Error("Unexpected provider host: " + url.hostname);
  }, async () => {
    const routed = await fetchChatWithProviderFallbacks({
      OPENROUTER_API_KEY: "test-openrouter-key",
      GEMINI_API_KEY: "test-gemini-key",
      GROQ_API_KEY: "test-groq-key",
      GROQ_MODEL: "invalid model name",
    } as never, messages);
    assert.equal(routed.provider, "groq");
    assert.equal(routed.model, "qwen/qwen3.8-27b");
    assert.match(await routed.response.text(), /Groq direct/);
  });

  await withFetch(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== "api.groq.com") {
      throw new Error("Unexpected provider host: " + url.hostname);
    }
    const authorization = new Headers(init?.headers).get("Authorization") ?? "";
    if (authorization === "Bearer test-groq-key-1") {
      return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 });
    }
    return groqSse("Groq second key");
  }, async () => {
    const routed = await fetchChatWithProviderFallbacks({
      GROQ_API_KEY: "test-groq-key-1",
      GROQ_API_KEY_2: "test-groq-key-2",
      GEMINI_API_KEY: "test-gemini-key",
    } as never, messages);
    assert.equal(routed.provider, "groq");
    assert.match(await routed.response.text(), /Groq second key/);
  });

  await withFetch(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== "api.groq.com") {
      throw new Error("Unexpected provider host: " + url.hostname);
    }
    const authorization = new Headers(init?.headers).get("Authorization") ?? "";
    if (authorization === "Bearer test-groq-key-1") throw new Error("Groq network failure");
    return groqSse("Groq after network error");
  }, async () => {
    const routed = await fetchChatWithProviderFallbacks({
      GROQ_API_KEY: "test-groq-key-1",
      GROQ_API_KEY_2: "test-groq-key-2",
    } as never, messages);
    assert.equal(routed.provider, "groq");
    assert.match(await routed.response.text(), /Groq after network error/);
  });

  await withFetch(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "api.groq.com") {
      return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429 });
    }
    throw new Error("Unexpected provider host: " + url.hostname);
  }, async () => {
    const routed = await fetchChatWithProviderFallbacks({
      GROQ_API_KEY: "test-groq-key",
    } as never, messages);
    assert.equal(routed.provider, "groq");
    assert.equal(routed.response.status, 429);
  });

  await withFetch(async () => {
    throw new Error("An aborted request must not call any provider.");
  }, async () => {
    await assert.rejects(
      fetchChatWithProviderFallbacks({
        GROQ_API_KEY: "test-groq-key",
      } as never, messages, AbortSignal.abort()),
      /All configured chat AI providers are unavailable/,
    );
  });

  await assert.rejects(
    fetchChatWithProviderFallbacks({
      OPENROUTER_API_KEY: "test-openrouter-key",
      GEMINI_API_KEY: "test-gemini-key",
    } as never, messages),
    /No Groq chat AI provider is configured/,
  );

  await assert.rejects(
    fetchChatWithProviderFallbacks({} as never, messages),
    /No Groq chat AI provider is configured/,
  );
}

run()
  .then(() => console.log("Chat provider routing coverage smoke tests passed."))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
