export type GeminiChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

interface GeminiStreamPart {
  text?: unknown;
}

interface GeminiStreamChunk {
  error?: { message?: string } | string;
  candidates?: Array<{
    content?: {
      parts?: GeminiStreamPart[];
    };
  }>;
}

function toGeminiContents(messages: GeminiChatMessage[]) {
  const contents = messages
    .filter((message) => message.role !== "system" && message.content.trim())
    .map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    }));

  const systemInstruction = messages
    .filter((message) => message.role === "system" && message.content.trim())
    .map((message) => message.content.trim())
    .join("\n\n");

  return {
    contents,
    ...(systemInstruction
      ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
      : {}),
  };
}

/**
 * Convert Google's SSE candidates into the OpenAI-compatible delta shape
 * consumed by the existing Developer Agent stream parser.
 */
export function adaptGeminiStreamToOpenAI(response: Response): Response {
  if (!response.body) return response;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let cancelled = false;

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let pending = "";

      const emitEvent = (event: string) => {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (!data || data === "[DONE]") return;

        let parsed: GeminiStreamChunk;
        try {
          parsed = JSON.parse(data) as GeminiStreamChunk;
        } catch {
          // Ignore malformed provider frames; later valid SSE events may still be usable.
          return;
        }
        if (parsed.error) throw new Error("Gemini returned an upstream stream error.");

        const textParts = (parsed.candidates ?? [])
          .flatMap((candidate) => candidate.content?.parts ?? [])
          .map((part) => part.text)
          .filter((part): part is string => typeof part === "string" && part.length > 0);

        for (const content of textParts) {
          if (cancelled) return;
          const chunk = {
            choices: [{ index: 0, delta: { content }, finish_reason: null }],
          };
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
          } catch {
            cancelled = true;
            return;
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let boundary = pending.indexOf("\n\n");
          while (boundary >= 0) {
            emitEvent(pending.slice(0, boundary));
            pending = pending.slice(boundary + 2);
            boundary = pending.indexOf("\n\n");
          }
        }

        pending += decoder.decode();
        if (pending.trim()) emitEvent(pending);
        if (!cancelled) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        }
      } catch (error) {
        if (!cancelled) {
          try { controller.error(error); } catch { /* downstream may already be closed */ }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // The source may already have released its reader.
        }
      }
    },
    async cancel(reason) {
      cancelled = true;
      await reader.cancel(reason).catch(() => undefined);
    },
  });

  const headers = new Headers(response.headers);
  headers.set("Content-Type", "text/event-stream; charset=utf-8");
  headers.set("Cache-Control", "no-cache, no-transform");
  headers.delete("Content-Length");
  headers.delete("Content-Encoding");

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Call the official Gemini API with a server-only API key. The key is sent in
 * a header, never in a URL, response, diagnostic, or client bundle.
 */
export async function fetchGeminiChat(
  apiKey: string,
  messages: GeminiChatMessage[],
  model = DEFAULT_GEMINI_MODEL,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  maxOutputTokens = 8192,
): Promise<Response> {
  const selectedModel = model.trim() || DEFAULT_GEMINI_MODEL;
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(selectedModel)) {
    throw new Error("Invalid Gemini model identifier.");
  }

  const payload = toGeminiContents(messages);
  if (payload.contents.length === 0) {
    throw new Error("Gemini request requires at least one user or assistant message.");
  }

  const response = await fetcher(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal,
      body: JSON.stringify({
        ...payload,
        generationConfig: { maxOutputTokens: Math.max(1, Math.floor(maxOutputTokens)) },
      }),
    },
  );

  return response.ok ? adaptGeminiStreamToOpenAI(response) : response;
}

export function getGeminiModel(configuredModel?: string): string {
  const candidate = configuredModel?.trim() || DEFAULT_GEMINI_MODEL;
  return /^[a-zA-Z0-9._-]{1,100}$/.test(candidate)
    ? candidate
    : DEFAULT_GEMINI_MODEL;
}


export type GeminiChatFallbackAttempt =
  | { kind: "skipped"; response?: never; error?: never; model: string }
  | { kind: "success" | "fallback" | "terminal"; response: Response; error?: never; model: string }
  | { kind: "network_error"; response?: never; error: unknown; model: string };

/**
 * Attempt the independent Gemini provider before moving to the next chat
 * provider. The caller supplies its retryability policy so the provider
 * adapter stays independent from the Worker router.
 */
export async function attemptGeminiChatFallback(
  apiKey: string,
  messages: GeminiChatMessage[],
  model: string,
  signal?: AbortSignal,
  shouldFallback: (status: number) => boolean = (status) => [404, 408, 429, 500, 502, 503, 504].includes(status),
  fetcher: typeof fetch = fetch,
): Promise<GeminiChatFallbackAttempt> {
  if (!apiKey.trim() || signal?.aborted) return { kind: "skipped", model };

  try {
    const response = await fetchGeminiChat(apiKey, messages, model, fetcher, signal);
    if (response.ok && response.body) return { kind: "success", response, model };
    if (!shouldFallback(response.status) && response.status !== 200) {
      return { kind: "terminal", response, model };
    }
    await response.body?.cancel().catch(() => undefined);
    return { kind: "fallback", response, model };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "network_error", error, model };
  }
}

const GEMINI_AUDIO_MIME_TYPES: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  webm: "audio/webm",
  aac: "audio/aac",
};

export type GeminiAudioTranscriptionResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number; model: string };

/**
 * Transcribe base64-encoded audio using Gemini multimodal audio understanding.
 * Useful especially for colloquial Bangladeshi Bengali where Whisper struggles.
 */
export async function transcribeAudioWithGemini(options: {
  apiKey: string;
  audioBase64: string;
  format: string;
  instruction: string;
  model?: string;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<GeminiAudioTranscriptionResult> {
  const selectedModel = getGeminiModel(options.model);
  const mimeType = GEMINI_AUDIO_MIME_TYPES[options.format.toLowerCase()];
  if (!mimeType || !options.apiKey.trim()) {
    return { ok: false, status: 400, model: selectedModel };
  }

  const fetcher = options.fetcher ?? fetch;
  const response = await fetcher(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": options.apiKey.trim(),
      },
      signal: options.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: options.instruction }] },
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType, data: options.audioBase64 } },
              { text: "Transcribe the spoken words verbatim." },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 2048,
        },
      }),
    },
  );

  if (!response.ok) {
    return { ok: false, status: response.status, model: selectedModel };
  }

  const payload = (await response.json()) as GeminiStreamChunk;
  const text = (payload.candidates ?? [])
    .flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();

  if (!text) {
    return { ok: false, status: 502, model: selectedModel };
  }
  return { ok: true, text, model: selectedModel };
}
