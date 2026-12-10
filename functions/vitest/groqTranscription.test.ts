import assert from "node:assert";
import { afterEach, test } from "vitest";
import { handleApiRequest } from "../api/[[path]].ts";
import { buildTranscriptionPrompt } from "../api/transcriptionPrompt.ts";
import { transcribeAudioWithGroq } from "../api/groqProvider.ts";

// Groq Whisper is the primary transcription fallback in this repo's CI LCOV
// pipeline, but the worker coverage for its request body (tryGroqTranscription)
// is only reachable through the live /api/assistant/transcribe handler. These
// tests drive that handler with a mocked global fetch so every Groq branch is
// recorded in the merged LCOV report.
const TEST_OWNER_TOKEN = "a".repeat(43);
const AUDIO_BASE64 = Buffer.from("coverage-audio-bytes").toString("base64");
const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const OPENROUTER_TRANSCRIBE_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
const GEMINI_TRANSCRIBE_URL_PREFIX = "https://generativelanguage.googleapis.com/v1beta/models/";

const originalGlobalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalGlobalFetch;
});

function transcribePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { audioBase64: AUDIO_BASE64, format: "mp3", ...overrides };
}

async function postTranscribe(
  env: Record<string, unknown>,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  return handleApiRequest(
    new Request("https://badboy.test/api/assistant/transcribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_OWNER_TOKEN}`,
      },
      body: JSON.stringify(payload),
      signal,
    }),
    { ...env, BADBOY_OWNER_TOKEN: TEST_OWNER_TOKEN } as never,
  );
}

function providerJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("transcribe - Groq Whisper Large-V3 transcribes Bengali audio with the Bengali seed prompt", async () => {
  const seen: {
    auth?: string;
    language?: FormDataEntryValue | null;
    prompt?: FormDataEntryValue | null;
    model?: FormDataEntryValue | null;
    temperature?: FormDataEntryValue | null;
    filename?: string;
    signal?: unknown;
  } = {};

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      seen.auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      const formData = init?.body as FormData;
      seen.language = formData.get("language");
      seen.prompt = formData.get("prompt");
      seen.model = formData.get("model");
      seen.temperature = formData.get("temperature");
      seen.filename = (formData.get("file") as File | null)?.name;
      seen.signal = init?.signal;
      assert.ok(seen.signal instanceof AbortSignal, "Groq transcription must forward an abort signal");
      assert.strictEqual(seen.signal?.aborted, false);
      return providerJson({ text: " Groq বাংলা ট্রান্সক্রিপশন সফল " });
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe({ GROQ_API_KEY: "test-groq-key" }, transcribePayload({ language: "bn-BD" }));
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.text, "Groq বাংলা ট্রান্সক্রিপশন সফল");
  assert.strictEqual(json.provider, "groq");
  assert.strictEqual(json.model, "whisper-large-v3");
  assert.strictEqual(seen.auth, "Bearer test-groq-key");
  assert.strictEqual(seen.language, "bn");
  assert.strictEqual(seen.prompt, buildTranscriptionPrompt("bn"));
  assert.strictEqual(seen.model, "whisper-large-v3");
  assert.strictEqual(seen.temperature, "0");
  assert.strictEqual(seen.filename, "audio.mp3");
});

test("transcribe - Groq Whisper normalizes English locale tags and omits the Bengali prompt", async () => {
  const seen: {
    language?: FormDataEntryValue | null;
    prompt?: FormDataEntryValue | null;
    filename?: string;
  } = {};

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      const formData = init?.body as FormData;
      seen.language = formData.get("language");
      seen.prompt = formData.get("prompt");
      seen.filename = (formData.get("file") as File | null)?.name;
      return providerJson({ text: "English transcription verified" });
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key" },
    transcribePayload({ format: "wav", language: "en-US" }),
  );
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.text, "English transcription verified");
  assert.strictEqual(json.provider, "groq");
  assert.strictEqual(seen.language, "en");
  assert.strictEqual(seen.prompt, null);
  assert.strictEqual(seen.filename, "audio.wav");
});

test("transcribe - missing language lets Groq Whisper detect the language actually spoken", async () => {
  const seen: { language?: FormDataEntryValue | null; prompt?: FormDataEntryValue | null } = {};
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url !== GROQ_TRANSCRIBE_URL) throw new Error(`Unexpected URL called: ${url}`);
    const formData = init?.body as FormData;
    seen.language = formData.get("language");
    seen.prompt = formData.get("prompt");
    return providerJson({ text: "স্বয়ংক্রিয় ভাষা শনাক্তকরণ" });
  }) as typeof globalThis.fetch;

  const response = await postTranscribe({ GROQ_API_KEY: "test-groq-key" }, transcribePayload());
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.text, "স্বয়ংক্রিয় ভাষা শনাক্তকরণ");
  assert.strictEqual(seen.language, null);
  assert.strictEqual(seen.prompt, null);
});

test("transcribe - Groq 429 falls back to OpenRouter Whisper without a language or prompt", async () => {
  const seen: { groqCalls: number; openrouterBody?: Record<string, unknown> } = { groqCalls: 0 };

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      seen.groqCalls += 1;
      return providerJson({}, 429);
    }
    if (url === OPENROUTER_TRANSCRIBE_URL) {
      seen.openrouterBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return providerJson({ text: "OpenRouter fallback transcript", usage: { total_tokens: 42 } });
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload(),
  );
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(seen.groqCalls, 1);
  assert.strictEqual(json.text, "OpenRouter fallback transcript");
  assert.strictEqual(json.provider, "openrouter");
  assert.strictEqual(json.model, "openai/whisper-large-v3");
  assert.deepStrictEqual(json.usage, { total_tokens: 42 });
  assert.strictEqual(seen.openrouterBody?.model, "openai/whisper-large-v3");
  assert.strictEqual(seen.openrouterBody?.language, undefined);
  assert.strictEqual(seen.openrouterBody?.prompt, undefined);
  assert.deepStrictEqual(seen.openrouterBody?.input_audio, { data: AUDIO_BASE64, format: "mp3" });
});

test("transcribe - Groq network failure is caught and recovered through OpenRouter", async () => {
  const seen: { groqCalls: number } = { groqCalls: 0 };

  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      seen.groqCalls += 1;
      throw new Error("connect ECONNREFUSED 127.0.0.1:443");
    }
    if (url === OPENROUTER_TRANSCRIBE_URL) {
      return providerJson({ text: "Recovered via OpenRouter" });
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(seen.groqCalls, 1);
  assert.strictEqual(json.text, "Recovered via OpenRouter");
  assert.strictEqual(json.provider, "openrouter");
});

test("transcribe - without GROQ_API_KEY the Groq branch is skipped and OpenRouter answers", async () => {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === OPENROUTER_TRANSCRIBE_URL) {
      return providerJson({ text: "OpenRouter without Groq" });
    }
    throw new Error(`Groq must not be called without GROQ_API_KEY: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.text, "OpenRouter without Groq");
  assert.strictEqual(json.provider, "openrouter");
});

test("transcribe - client abort during the Groq call stops at 499 without any further provider call", async () => {
  const controller = new AbortController();
  const seen: { groqCalls: number } = { groqCalls: 0 };

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      seen.groqCalls += 1;
      assert.ok(init?.signal instanceof AbortSignal);
      controller.abort("client cancelled");
      return providerJson({}, 429);
    }
    throw new Error(`No provider may be contacted after the client abort: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
    controller.signal,
  );
  assert.strictEqual(response.status, 499);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_CANCELLED");
  assert.strictEqual(seen.groqCalls, 1);
});

test("transcribe - Groq 500 without an OpenRouter key returns TRANSCRIPTION_UPSTREAM_FAILED", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      return providerJson({}, 500);
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe({ GROQ_API_KEY: "test-groq-key" }, transcribePayload());
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_UPSTREAM_FAILED");
});

test("transcribe - Groq returns empty text body and falls through to 502 without OpenRouter", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) {
      return providerJson({ text: "" }, 200);
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe({ GROQ_API_KEY: "test-groq-key" }, transcribePayload());
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_UPSTREAM_FAILED");
});

test("transcribe - Gemini without a language receives the language-agnostic instruction and a 400 falls through to 502", async () => {
  const seen: { instruction?: string } = {};

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.startsWith(GEMINI_TRANSCRIBE_URL_PREFIX)) {
      const body = JSON.parse(String(init?.body)) as {
        systemInstruction?: { parts?: Array<{ text?: unknown }> };
      };
      const instruction = body.systemInstruction?.parts?.[0]?.text;
      seen.instruction = typeof instruction === "string" ? instruction : undefined;
      return providerJson({}, 400);
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe({ GEMINI_API_KEY: "test-gemini-key" }, transcribePayload());
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_UPSTREAM_FAILED");
  assert.ok(
    typeof seen.instruction === "string" && seen.instruction.includes("in the language spoken"),
    "Gemini instruction must be the language-agnostic variant when no language is requested",
  );
  assert.ok(!seen.instruction?.includes('language "en"'));
});

test("transcribeAudioWithGroq rejects an empty API key without calling fetch", async () => {
  let called = false;
  const result = await transcribeAudioWithGroq({
    apiKey: "   ",
    audioBase64: AUDIO_BASE64,
    format: "mp3",
    fetcher: async () => {
      called = true;
      return new Response("unreachable", { status: 200 });
    },
  });
  assert.equal(called, false);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 400);
    assert.equal(result.model, "whisper-large-v3");
  }
});

test("transcribe - Bengali language prefers Gemini first when GEMINI_API_KEY is set", async () => {
  let geminiCalled = false;
  let groqCalled = false;

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url.startsWith(GEMINI_TRANSCRIBE_URL_PREFIX)) {
      geminiCalled = true;
      return providerJson({ candidates: [{ content: { parts: [{ text: "Gemini বাংলা ট্রান্সক্রিপশন" }] } }] }, 200);
    }
    if (url === GROQ_TRANSCRIBE_URL) {
      groqCalled = true;
      throw new Error("Groq must not be called when Gemini is preferred for Bengali");
    }
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GEMINI_API_KEY: "test-gemini-key" },
    transcribePayload({ language: "bn-BD" }),
  );
  assert.strictEqual(response.status, 200);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.text, "Gemini বাংলা ট্রান্সক্রিপশন");
  assert.strictEqual(json.provider, "gemini");
  assert.ok(geminiCalled, "Gemini must be called first for Bengali language");
  assert.ok(!groqCalled, "Groq must not be called when Gemini handles Bengali");
});

test("transcribe - OpenRouter 429 surfaces OPENROUTER_RATE_LIMIT", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) return providerJson({}, 500);
    if (url === OPENROUTER_TRANSCRIBE_URL) return providerJson({}, 429);
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 429);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "OPENROUTER_RATE_LIMIT");
  assert.ok((json.error as string).includes("rate limit"));
});

test("transcribe - OpenRouter non-ok status surfaces TRANSCRIPTION_UPSTREAM_FAILED", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) return providerJson({}, 500);
    if (url === OPENROUTER_TRANSCRIBE_URL) return providerJson({ error: "bad gateway" }, 502);
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_UPSTREAM_FAILED");
  assert.ok((json.error as string).includes("HTTP 502"));
});

test("transcribe - OpenRouter missing text surfaces TRANSCRIPTION_EMPTY", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) return providerJson({}, 500);
    if (url === OPENROUTER_TRANSCRIBE_URL) return providerJson({ usage: { total_tokens: 1 } }, 200);
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_EMPTY");
});

test("transcribe - OpenRouter network failure surfaces TRANSCRIPTION_REQUEST_FAILED", async () => {
  globalThis.fetch = (async (url: string) => {
    if (url === GROQ_TRANSCRIBE_URL) return providerJson({}, 500);
    if (url === OPENROUTER_TRANSCRIBE_URL) throw new Error("socket hang up");
    throw new Error(`Unexpected URL called: ${url}`);
  }) as typeof globalThis.fetch;

  const response = await postTranscribe(
    { GROQ_API_KEY: "test-groq-key", OPENROUTER_API_KEY: "test-openrouter-key" },
    transcribePayload({ language: "en" }),
  );
  assert.strictEqual(response.status, 502);
  const json = (await response.json()) as Record<string, unknown>;
  assert.strictEqual(json.code, "TRANSCRIPTION_REQUEST_FAILED");
});