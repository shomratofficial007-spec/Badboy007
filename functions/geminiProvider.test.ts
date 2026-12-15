import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchChatWithProviderFallbacks, handleApiRequest } from "./api/[[path]].ts";
import {
  adaptGeminiStreamToGroq,
  attemptGeminiChatFallback,
  fetchGeminiChat,
  getGeminiModel,
  transcribeAudioWithGemini,
} from "./api/geminiProvider.ts";


const CHAT_TEST_OWNER_TOKEN = "a".repeat(43);

function chatRequest(env: Record<string, unknown>): Promise<Response> {
  return handleApiRequest(
    new Request("https://badboy.test/api/assistant/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CHAT_TEST_OWNER_TOKEN}`,
      },
      body: JSON.stringify({ message: "Hello from Node coverage test" }),
    }),
    { ...env, BADBOY_OWNER_TOKEN: CHAT_TEST_OWNER_TOKEN } as never,
  );
}


describe("direct provider routing coverage", () => {
  const messages = [
    { role: "system" as const, content: "Be concise." },
    { role: "user" as const, content: "Hello." },
  ];

  it("returns the Groq stream directly without consulting OpenRouter or Gemini", async () => {
    const originalFetch = globalThis.fetch;
    let groqCalled = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "api.groq.com") {
        groqCalled = true;
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-groq-key");
        return new Response(
          'data: {"choices":[{"delta":{"content":"direct Groq"}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error("Unexpected provider host: " + url.hostname);
    }) as typeof fetch;
    try {
      const routed = await fetchChatWithProviderFallbacks({
        OPENROUTER_API_KEY: "test-openrouter-key",
        GEMINI_API_KEY: "test-gemini-key",
        GROQ_API_KEY: "test-groq-key",
      } as never, messages);
      assert.equal(routed.provider, "groq");
      assert.equal(routed.model, "qwen/qwen3.8-27b");
      assert.match(await routed.response.text(), /direct Groq/);
      assert.equal(groqCalled, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("throws when no Groq key is configured, even if other providers are set", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("No provider must be called without a Groq key");
    }) as typeof fetch;
    try {
      await assert.rejects(
        fetchChatWithProviderFallbacks({
          OPENROUTER_API_KEY: "test-openrouter-key",
          GEMINI_API_KEY: "test-gemini-key",
        } as never, messages),
        /No Groq chat AI provider is configured/,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});


describe("server chat Groq-only routing (Node coverage suite)", () => {
  it("falls through to the next Groq key when the first is rate limited", async () => {
    const originalFetch = globalThis.fetch;
    const attemptedKeys: string[] = [];
    let geminiCalled = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "api.groq.com") {
        const authorization = new Headers(init?.headers).get("Authorization") ?? "";
        attemptedKeys.push(authorization);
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
    try {
      const response = await chatRequest({
        GROQ_API_KEY: "test-groq-key-1",
        GROQ_API_KEY_2: "test-groq-key-2",
        GEMINI_API_KEY: "test-gemini-key",
      });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Groq second key/);
      assert.equal(attemptedKeys.length, 2);
      assert.notEqual(attemptedKeys[0], attemptedKeys[1]);
      assert.equal(geminiCalled, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses Groq directly and never consults Gemini", async () => {
    const originalFetch = globalThis.fetch;
    let geminiCalled = false;
    let groqCalled = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "generativelanguage.googleapis.com") {
        geminiCalled = true;
        return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429 });
      }
      if (url.hostname === "api.groq.com") {
        groqCalled = true;
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-groq-key");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.model, "qwen/qwen3.8-27b");
        assert.equal(body.stream, true);
        return new Response(
          'data: {"choices":[{"delta":{"content":"Groq direct"}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error("Unexpected provider host: " + url.hostname);
    }) as typeof fetch;
    try {
      const response = await chatRequest({
        GEMINI_API_KEY: "test-gemini-key",
        GROQ_API_KEY: "test-groq-key",
      });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Groq direct/);
      assert.equal(geminiCalled, false);
      assert.equal(groqCalled, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns 503 when only Gemini is configured (Groq-only route)", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("No provider must be called without a Groq key");
    }) as typeof fetch;
    try {
      const response = await chatRequest({ GEMINI_API_KEY: "test-gemini-key" });
      assert.equal(response.status, 503);
      const payload = await response.json() as { code: string };
      assert.equal(payload.code, "AI_NOT_CONFIGURED");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("tries the next Groq key after a Groq 400 from the first key", async () => {
    const originalFetch = globalThis.fetch;
    let groqAttempts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "api.groq.com") {
        groqAttempts += 1;
        if (groqAttempts === 1) {
          return new Response(JSON.stringify({ error: { message: "invalid request" } }), { status: 400 });
        }
        return new Response(
          'data: {"choices":[{"delta":{"content":"Groq recovered"}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error("Unexpected provider host: " + url.hostname);
    }) as typeof fetch;
    try {
      const response = await chatRequest({
        GEMINI_API_KEY: "test-gemini-key",
        GROQ_API_KEY: "test-groq-key-1",
        GROQ_API_KEY_2: "test-groq-key-2",
      });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Groq recovered/);
      assert.equal(groqAttempts, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});



describe("Gemini chat fallback adapter", () => {
  const messages = [
    { role: "system" as const, content: "Be concise." },
    { role: "user" as const, content: "Hello." },
  ];

  it("returns a streaming success result", async () => {
    const response = new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"Gemini adapter success"}]}}]}\n\n',
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
    const result = await attemptGeminiChatFallback(
      "test-gemini-key",
      messages,
      "gemini-3.5-flash-lite",
      undefined,
      undefined,
      async () => response,
    );
    assert.equal(result.kind, "success");
    if (result.kind === "success") assert.equal(result.response.status, 200);
  });

  it("returns a retryable fallback result and cancels the response body", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("rate limited"));
      },
      cancel() { cancelled = true; },
    });
    const response = new Response(body, { status: 429 });
    const result = await attemptGeminiChatFallback(
      "test-gemini-key",
      messages,
      "gemini-3.5-flash-lite",
      undefined,
      undefined,
      async () => response,
    );
    assert.equal(result.kind, "fallback");
    assert.equal(cancelled, true);
  });

  it("returns a terminal result for non-retryable provider errors", async () => {
    const result = await attemptGeminiChatFallback(
      "test-gemini-key",
      messages,
      "gemini-3.5-flash-lite",
      undefined,
      () => false,
      async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 }),
    );
    assert.equal(result.kind, "terminal");
    if (result.kind === "terminal") assert.equal(result.response.status, 400);
  });

  it("returns a network error result when Gemini cannot be reached", async () => {
    const result = await attemptGeminiChatFallback(
      "test-gemini-key",
      messages,
      "gemini-3.5-flash-lite",
      undefined,
      undefined,
      async () => { throw new Error("Gemini network failure"); },
    );
    assert.equal(result.kind, "network_error");
    if (result.kind === "network_error") assert.match(String(result.error), /Gemini network failure/);
  });

  it("skips Gemini when the key is missing or the request is already aborted", async () => {
    const missingKey = await attemptGeminiChatFallback("", messages, "gemini-3.5-flash-lite");
    const aborted = await attemptGeminiChatFallback(
      "test-gemini-key",
      messages,
      "gemini-3.5-flash-lite",
      AbortSignal.abort(),
    );
    assert.equal(missingKey.kind, "skipped");
    assert.equal(aborted.kind, "skipped");
  });
});


describe("Gemini Developer Agent provider adapter (Node coverage suite)", () => {
  it("builds Gemini contents, combines system instructions, and keeps the key in a header", async () => {
    const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.match(String(input), /\/models\/gemini-3\.5-flash-lite:streamGenerateContent/);
      assert.equal(String(input).includes("server-secret"), false);
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "server-secret");
      assert.equal(init?.method, "POST");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.systemInstruction.parts[0].text, "first instruction\n\nsecond instruction");
      assert.deepEqual(body.contents, [
        { role: "user", parts: [{ text: "hello" }] },
        { role: "model", parts: [{ text: "prior answer" }] },
      ]);
      assert.equal(body.generationConfig.maxOutputTokens, 8192);
      return new Response("upstream", { status: 200 });
    };
    const response = await fetchGeminiChat("server-secret", [
      { role: "system", content: " first instruction " },
      { role: "user", content: "hello" },
      { role: "assistant", content: "prior answer" },
      { role: "system", content: "second instruction" },
      { role: "user", content: "   " },
    ], undefined, fetcher);
    assert.equal(response.status, 200);
  });

  it("forwards the caller abort signal to the Gemini upstream request", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | null | undefined;
    await fetchGeminiChat(
      "secret",
      [{ role: "user", content: "test" }],
      undefined,
      async (_input, init) => {
        capturedSignal = init?.signal;
        return new Response(null, { status: 503 });
      },
      controller.signal,
    );
    assert.equal(capturedSignal, controller.signal);
  });

  it("uses the default model when the configured value is blank", async () => {
    let requested = "";
    await fetchGeminiChat("secret", [{ role: "user", content: "test" }], "  ", async (url) => {
      requested = String(url);
      return new Response(null, { status: 204 });
    });
    assert.match(requested, /gemini-3\.5-flash-lite/);
  });

  it("converts multiple Gemini text parts into Groq-compatible stream deltas", async () => {
    const source = new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"Hello "},{"text":"world"}]}}]}\n\n',
      { headers: { "Content-Type": "text/event-stream" } },
    );
    const adapted = adaptGeminiStreamToGroq(source);
    const output = await adapted.text();
    assert.match(output, /"content":"Hello "/);
    assert.match(output, /"content":"world"/);
    assert.match(output, /data: \[DONE\]/);
    assert.match(adapted.headers.get("Content-Type") ?? "", /text\/event-stream/);
    assert.match(adapted.headers.get("Cache-Control") ?? "", /no-cache/);
  });

  it("handles chunk boundaries, CRLF, malformed JSON, empty text, and upstream DONE events", async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'data: {"candidates":[{"content":{"parts":[{"text":"split',
      ' event"}]}}]}\r\n\r\ndata: not-json\r\n\r\n',
      'data: {"candidates":[{"content":{"parts":[{"text":""},{"text":7},{"text":"second"}]}}]}\r\n\r\ndata: [DONE]\r\n\r\n',
    ];
    let index = 0;
    const source = new Response(new ReadableStream({
      pull(controller) {
        if (index < chunks.length) controller.enqueue(encoder.encode(chunks[index++]));
        else controller.close();
      },
    }));
    const output = await adaptGeminiStreamToGroq(source).text();
    assert.match(output, /"content":"split event"/);
    assert.match(output, /"content":"second"/);
    assert.doesNotMatch(output, /not-json/);
    assert.equal((output.match(/data: \[DONE\]/g) ?? []).length, 1);
  });

  it("flushes a final event without a trailing blank line", async () => {
    const source = new Response('data: {"candidates":[{"content":{"parts":[{"text":"final"}]}}]}');
    const output = await adaptGeminiStreamToGroq(source).text();
    assert.match(output, /"content":"final"/);
    assert.match(output, /data: \[DONE\]/);
  });

  it("ignores candidates and parts without text", async () => {
    const source = new Response(
      'data: {"candidates":[{},{ "content":{"parts":[{"inlineData":"ignored"}]}}]}\n\n',
    );
    assert.equal(await adaptGeminiStreamToGroq(source).text(), "data: [DONE]\n\n");
  });

  it("returns a response with no body unchanged", () => {
    const source = new Response(null, { status: 204 });
    assert.equal(adaptGeminiStreamToGroq(source), source);
  });

  it("preserves upstream status and safe headers while removing stale body headers", async () => {
    const source = new Response("data: {}\n\n", {
      status: 202,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "public",
        "Content-Length": "10",
        "Content-Encoding": "gzip",
        "X-Upstream": "kept",
      },
    });
    const adapted = adaptGeminiStreamToGroq(source);
    assert.equal(adapted.status, 202);
    assert.equal(adapted.headers.get("X-Upstream"), "kept");
    assert.equal(adapted.headers.has("Content-Length"), false);
    assert.equal(adapted.headers.has("Content-Encoding"), false);
    assert.equal(adapted.headers.get("Cache-Control"), "no-cache, no-transform");
    await adapted.text();
  });

  it("propagates a stream read failure to the consumer", async () => {
    const source = new Response(new ReadableStream({
      start(controller) { controller.error(new Error("stream interrupted")); },
    }));
    const adapted = adaptGeminiStreamToGroq(source);
    await assert.rejects(adapted.text(), /stream interrupted/);
  });

  it("rejects an unsafe model before performing a network request", async () => {
    let called = false;
    await assert.rejects(
      fetchGeminiChat("secret", [{ role: "user", content: "test" }], "https://attacker.invalid", async () => {
        called = true;
        return new Response();
      }),
      /Invalid Gemini model identifier/,
    );
    assert.equal(called, false);
  });

  it("rejects empty conversations and system-only conversations", async () => {
    let called = false;
    const fetcher = async () => { called = true; return new Response(); };
    await assert.rejects(fetchGeminiChat("secret", [], undefined, fetcher), /at least one user or assistant message/);
    await assert.rejects(fetchGeminiChat("secret", [{ role: "system", content: "only system" }], undefined, fetcher), /at least one user or assistant message/);
    await assert.rejects(fetchGeminiChat("secret", [{ role: "user", content: "   " }], undefined, fetcher), /at least one user or assistant message/);
    assert.equal(called, false);
  });

  it("returns non-success upstream responses unchanged", async () => {
    const response = await fetchGeminiChat("secret", [{ role: "user", content: "test" }], undefined, async () =>
      new Response('{"error":{"message":"rate limited"}}', { status: 429 }),
    );
    assert.equal(response.status, 429);
    assert.match(await response.text(), /rate limited/);
  });

  it("propagates network failures", async () => {
    await assert.rejects(
      fetchGeminiChat("secret", [{ role: "user", content: "test" }], undefined, async () => {
        throw new Error("network offline");
      }),
      /network offline/,
    );
  });

  it("normalizes configured model values and falls back for unsafe identifiers", () => {
    assert.equal(getGeminiModel(" gemini-3.5-flash-lite "), "gemini-3.5-flash-lite");
    assert.equal(getGeminiModel(""), "gemini-3.5-flash-lite");
    assert.equal(getGeminiModel(undefined), "gemini-3.5-flash-lite");
    assert.equal(getGeminiModel("https://attacker.invalid"), "gemini-3.5-flash-lite");
    assert.equal(getGeminiModel("model with spaces"), "gemini-3.5-flash-lite");
  });

  it("transcribes m4a audio via Gemini with audio/mp4 MIME mapping and rejects empty results", async () => {
    const okResult = await transcribeAudioWithGemini({
      apiKey: "secret-key",
      audioBase64: "YXVkaW8=",
      format: "m4a",
      instruction: "Transcribe Bengali verbatim.",
      fetcher: async (input, init) => {
        assert.match(String(input), /:generateContent$/);
        assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "secret-key");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.contents[0].parts[0].inlineData.mimeType, "audio/mp4");
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "  আজ আবহাওয়া ভালো  " }] } }] }),
          { status: 200 },
        );
      },
    });
    assert.deepEqual(okResult, {
      ok: true,
      text: "আজ আবহাওয়া ভালো",
      model: "gemini-3.5-flash-lite",
    });

    const emptyResult = await transcribeAudioWithGemini({
      apiKey: "secret-key",
      audioBase64: "YXVkaW8=",
      format: "m4a",
      instruction: "Transcribe",
      fetcher: async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 }),
    });
    assert.equal(emptyResult.ok, false);
  });

  it("rejects empty Gemini API key without calling the upstream", async () => {
    let called = false;
    const result = await transcribeAudioWithGemini({
      apiKey: "   ",
      audioBase64: "YXVkaW8=",
      format: "m4a",
      instruction: "Transcribe",
      fetcher: async () => {
        called = true;
        return new Response("unreachable", { status: 200 });
      },
    });
    assert.equal(called, false);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.model, "gemini-3.5-flash-lite");
    }
  });

  it("rejects unsupported audio format without calling the upstream", async () => {
    let called = false;
    const result = await transcribeAudioWithGemini({
      apiKey: "secret-key",
      audioBase64: "YXVkaW8=",
      format: "xyz-unknown-format",
      instruction: "Transcribe",
      fetcher: async () => {
        called = true;
        return new Response("unreachable", { status: 200 });
      },
    });
    assert.equal(called, false);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 400);
      assert.equal(result.model, "gemini-3.5-flash-lite");
    }
  });
});
