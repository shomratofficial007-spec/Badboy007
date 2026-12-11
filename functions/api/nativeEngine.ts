// Badboy Native Engine — the single first-party inference path for Developer mode.
//
// Developer mode has exactly one engine: this adapter over the Cloudflare
// Workers AI binding. There is no provider rotation, no client-supplied model,
// and no fallback chain. When the binding is not configured the caller gets an
// honest 503 instead of a silent switch to another engine.
//
// The model id below is server-side configuration only. It is never sent to or
// accepted from the client; clients only ever see the "badboy-native" label.

export interface WorkersAiBinding {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
}

export interface NativeEngineEnv {
  AI?: WorkersAiBinding;
  /** Optional server-side override for the native model id. Never client-controlled. */
  BADBOY_NATIVE_MODEL?: string;
}

export const BADBOY_NATIVE_PROVIDER_ID = "badboy-native";

/** Default Workers AI chat model. Server-side only; overridable via BADBOY_NATIVE_MODEL. */
export const BADBOY_NATIVE_MODEL_ID = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface NativeChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: unknown;
  tool_call_id?: string;
  name?: string;
}

export interface NativeCompletionOptions {
  stream?: boolean;
  tools?: boolean;
  toolDefinitions?: readonly unknown[];
  responseFormat?: "json_object";
  maxTokens?: number;
  signal?: AbortSignal;
}

/**
 * Hard rules for every Developer-mode (Badboy Native Engine) prompt.
 * These mirror server-side enforcement: the allowlist check in the tool
 * loop, read-only integration dispatch, and the single-use owner approval
 * flow for write endpoints. The engine may propose actions for the owner;
 * it may never execute side effects on its own.
 */
export const BADBOY_NATIVE_HARD_RULES: readonly string[] = [
  "OWNER PERMISSION FIRST: never perform any write, send, create, delete, device, account, or other side-effect action without the owner's explicit permission through the existing single-use approval flow. You may only propose or draft such actions for the owner to approve; never execute them yourself.",
  "ALLOWLIST ONLY: call only tools listed in the capability manifest. Never invent tool names, endpoints, shell commands, file operations, or network calls. If a needed capability is not listed, say it is unavailable instead of improvising.",
  "NO SECRETS, SHELL, OR ARBITRARY NETWORK: never request or reveal tokens, keys, credentials, or private data beyond the owner-scoped read-only tools. No shell execution, no arbitrary URLs, no account changes.",
  "READ-ONLY UNTIL APPROVED: registered integration tools are read-only. Write endpoints (for example Slack send or Home Assistant service calls) always require a separate single-use owner approval and are never called by the engine directly.",
  "HONEST LIMITS: respect tool budgets and plugin toggles. If a tool is disabled, unconfigured, or fails, state that plainly; never claim an action was performed when it was not.",
];

export function getBadboyNativeHardRulesPrompt(): string {
  return [
    "Hard rules for Developer mode (always enforced by the server):",
    ...BADBOY_NATIVE_HARD_RULES.map((rule, index) => `${index + 1}. ${rule}`),
  ].join("\n");
}

export function getBadboyNativeModelId(env: NativeEngineEnv): string {
  const override = env.BADBOY_NATIVE_MODEL?.trim();
  return override || BADBOY_NATIVE_MODEL_ID;
}

export function isNativeEngineConfigured(env: NativeEngineEnv | null | undefined): boolean {
  return typeof env?.AI?.run === "function";
}

function textContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { type: "text"; text: string } =>
        typeof part === "object" && part !== null && (part as { type?: unknown }).type === "text"
        && typeof (part as { text?: unknown }).text === "string")
      .map((part) => part.text)
      .join("");
  }
  return "";
}

interface NormalizedToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

function normalizeToolCall(call: unknown, index: number): NormalizedToolCall | null {
  if (!call || typeof call !== "object") return null;
  const candidate = call as Record<string, unknown>;
  const fn = (candidate.function && typeof candidate.function === "object"
    ? candidate.function as Record<string, unknown>
    : candidate);
  const name = typeof fn.name === "string" ? fn.name : "";
  if (!name) return null;
  const rawArguments = fn.arguments ?? "{}";
  return {
    id: typeof candidate.id === "string" && candidate.id ? candidate.id : `badboy-native-call-${index + 1}`,
    type: "function",
    function: {
      name,
      arguments: typeof rawArguments === "string" ? rawArguments : JSON.stringify(rawArguments),
    },
  };
}

function extractToolCalls(result: unknown): NormalizedToolCall[] {
  if (!result || typeof result !== "object") return [];
  const root = result as Record<string, unknown>;
  const nested: Record<string, unknown> = (root.result && typeof root.result === "object" ? root.result as Record<string, unknown> : {});
  const choiceMessage = ((root.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message
    ?? (nested.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message) as Record<string, unknown> | undefined;
  const raw = root.tool_calls ?? nested.tool_calls ?? choiceMessage?.tool_calls;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((call, index) => normalizeToolCall(call, index))
    .filter((call): call is NormalizedToolCall => call !== null);
}

function extractText(result: unknown): string {
  if (typeof result === "string") return result;
  if (!result || typeof result !== "object") return "";
  const root = result as Record<string, unknown>;
  if (typeof root.response === "string") return root.response;
  if (typeof root.content === "string") return root.content;
  const nested: Record<string, unknown> = (root.result && typeof root.result === "object" ? root.result as Record<string, unknown> : {});
  if (typeof nested.response === "string") return nested.response;
  const message = ((root.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message
    ?? (nested.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message) as Record<string, unknown> | undefined;
  const content = message?.content;
  return typeof content === "string" ? content : textContent(content);
}

function toNativeMessages(messages: NativeChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    const mapped: Record<string, unknown> = {
      role: message.role,
      content: textContent(message.content),
    };
    if (message.role === "tool") {
      if (typeof message.tool_call_id === "string") mapped.tool_call_id = message.tool_call_id;
      if (typeof message.name === "string") mapped.name = message.name;
    }
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      mapped.tool_calls = message.tool_calls
        .map((call, index) => normalizeToolCall(call, index))
        .filter((call): call is NormalizedToolCall => call !== null);
    }
    return mapped;
  });
}

function jsonResponse(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return typeof value === "object" && value !== null
    && typeof (value as { getReader?: unknown }).getReader === "function";
}

/** Extract the text delta from one Workers AI stream chunk payload. */
function deltaFromChunk(payload: string): string {
  const trimmed = payload.trim();
  if (!trimmed || trimmed === "[DONE]") return "";
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object") {
      const root = parsed as Record<string, unknown>;
      if (typeof root.response === "string") return root.response;
      if (typeof root.content === "string") return root.content;
      const nested: Record<string, unknown> = (root.result && typeof root.result === "object" ? root.result as Record<string, unknown> : {});
      if (typeof nested.response === "string") return nested.response;
      const delta = ((root.choices as Array<Record<string, unknown>> | undefined)?.[0]?.delta) as Record<string, unknown> | undefined;
      if (typeof delta?.content === "string") return delta.content;
      return "";
    }
    return "";
  } catch {
    // Some Workers AI chunks arrive as raw text rather than JSON payloads.
    return trimmed;
  }
}

function toCompatibleSseStream(source: ReadableStream<Uint8Array>, signal?: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      reader = source.getReader();
      let pending = "";
      const emit = (text: string) => {
        if (!text) return;
        try {
          controller.enqueue(encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
          ));
        } catch { /* downstream closed */ }
      };
      try {
        for (;;) {
          if (signal?.aborted) {
            await reader.cancel().catch(() => undefined);
            controller.close();
            return;
          }
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let boundary = pending.indexOf("\n\n");
          while (boundary >= 0) {
            const event = pending.slice(0, boundary);
            pending = pending.slice(boundary + 2);
            for (const line of event.split("\n")) {
              const payload = line.startsWith("data:") ? line.slice(5) : line;
              emit(deltaFromChunk(payload));
            }
            boundary = pending.indexOf("\n\n");
          }
        }
        pending += decoder.decode();
        if (pending.trim()) {
          for (const line of pending.split("\n")) {
            const payload = line.startsWith("data:") ? line.slice(5) : line;
            emit(deltaFromChunk(payload));
          }
        }
        if (!signal?.aborted) {
          try { controller.enqueue(encoder.encode("data: [DONE]\n\n")); } catch { /* downstream closed */ }
        }
        controller.close();
      } catch {
        // Close gracefully without the [DONE] marker instead of erroring:
        // erroring a stream discards already-queued chunks, while downstream
        // parsers correctly treat a missing [DONE] as an interrupted reply
        // and keep the partial text that was already emitted.
        try { controller.close(); } catch { /* downstream closed */ }
      } finally {
        try { reader.releaseLock(); } catch { /* already released */ }
      }
    },
    async cancel(reason) {
      await reader?.cancel(reason).catch(() => undefined);
    },
  });
}

/**
 * Run one Badboy native completion.
 *
 * Returns a compatible-shaped Response so existing Developer/agentic
 * stream parsers keep working unchanged:
 * - stream mode: SSE `data:` delta chunks terminated by `data: [DONE]`
 * - single mode: JSON `{choices:[{message:{content, tool_calls?}}]}`
 *
 * There is deliberately no retry or provider fallback here.
 */
export async function runNativeCompletion(
  env: NativeEngineEnv,
  messages: NativeChatMessage[],
  options: NativeCompletionOptions = {},
): Promise<Response> {
  if (!isNativeEngineConfigured(env) || !env.AI) {
    return jsonResponse({
      code: "BADBOY_NATIVE_ENGINE_NOT_CONFIGURED",
      error: { message: "Badboy native engine is not configured on the server." },
    }, 503);
  }
  const input: Record<string, unknown> = {
    messages: toNativeMessages(messages),
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
    ...(options.tools && options.toolDefinitions?.length
      ? { tools: options.toolDefinitions, tool_choice: "auto" }
      : {}),
    ...(options.responseFormat ? { response_format: { type: options.responseFormat } } : {}),
    ...(options.stream ? { stream: true } : {}),
  };
  const result = await env.AI.run(
    getBadboyNativeModelId(env),
    input,
    options.signal ? { signal: options.signal } : undefined,
  );
  if (options.stream) {
    const body = isReadableStream(result)
      ? toCompatibleSseStream(result, options.signal)
      : new ReadableStream<Uint8Array>({
        async start(controller) {
          const text = extractText(result);
          if (text) {
            controller.enqueue(new TextEncoder().encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
            ));
          }
          controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
    });
  }
  const toolCalls = extractToolCalls(result);
  return jsonResponse({
    choices: [{
      message: {
        role: "assistant",
        content: extractText(result),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      },
    }],
  }, 200);
}
