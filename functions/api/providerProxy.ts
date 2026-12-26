import {
  isBannedProviderModelId,
  isValidProviderModelId,
} from "./providerModelPolicy.ts";

type ProviderId = "groq" | "gemini" | "together" | "cerebras" | "sambanova" | "mistral" | "cloudflare" | "cohere" | "nvidia" | "custom";
type ChatRole = "system" | "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
};

const PROVIDER_BASE_URLS: Record<Exclude<ProviderId, "custom">, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  cerebras: "https://api.cerebras.ai/v1",
  sambanova: "https://api.sambanova.ai/v1",
  mistral: "https://api.mistral.ai/v1",
  cloudflare: "",
  cohere: "https://api.cohere.ai/compatibility/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, X-Provider-Key",
  "Cache-Control": "no-store",
};

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function providerIdFrom(value: unknown): ProviderId | null {
  return value === "groq" ||
    value === "gemini" ||
    value === "together" ||
    value === "cerebras" ||
    value === "sambanova" ||
    value === "mistral" ||
    value === "cloudflare" ||
    value === "cohere" ||
    value === "nvidia" ||
    value === "custom"
    ? value
    : null;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || host.includes(":") || host.startsWith("[")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return [
    "localhost",
    ".localhost",
    ".local",
    ".internal",
    ".test",
    ".invalid",
    ".example",
    ".onion",
  ].some((suffix) => host === suffix || host.endsWith(suffix));
}

function resolveProviderBaseUrl(providerId: ProviderId, value: unknown): string | null {
  const supplied = typeof value === "string" ? value.trim() : "";
  const raw = supplied || (providerId === "custom" ? "" : PROVIDER_BASE_URLS[providerId]);
  if (!raw || raw.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.port !== "" && parsed.port !== "443") ||
    isBlockedHostname(parsed.hostname)
  ) {
    return null;
  }

  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function providerKeyFrom(request: Request): string | null {
  const key = request.headers.get("X-Provider-Key")?.trim() ?? "";
  if (!key || key.length > 4096 || /[\r\n]/.test(key)) return null;
  return key;
}

function buildUpstreamHeaders(providerId: ProviderId, apiKey: string, accept: string): Headers {
  const headers = new Headers({
    Authorization: "Bearer " + apiKey,
    Accept: accept,
  });
  return headers;
}

const MAX_PROVIDER_CHAT_MESSAGES = 12;
const MAX_PROVIDER_MESSAGE_CHARS = 12_000;
const MAX_PROVIDER_TOTAL_CHARS = 48_000;

function validateMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length < 1) return null;

  // Keep the most recent messages when the client overshoots the cap.
  // Prefer retaining a leading system message so persona/instructions survive.
  let source: unknown[] = value;
  if (value.length > MAX_PROVIDER_CHAT_MESSAGES) {
    const first = value[0];
    const keepSystem =
      first &&
      typeof first === "object" &&
      first !== null &&
      !Array.isArray(first) &&
      (first as { role?: unknown }).role === "system";
    if (keepSystem) {
      source = [first, ...value.slice(-(MAX_PROVIDER_CHAT_MESSAGES - 1))];
    } else {
      source = value.slice(-MAX_PROVIDER_CHAT_MESSAGES);
    }
  }

  let totalCharacters = 0;
  const messages: ChatMessage[] = [];
  for (const item of source) {
    if (!isRecord(item)) return null;
    if (item.role !== "system" && item.role !== "user" && item.role !== "assistant") return null;
    if (typeof item.content !== "string" || item.content.length > MAX_PROVIDER_MESSAGE_CHARS) return null;
    totalCharacters += item.content.length;
    if (totalCharacters > MAX_PROVIDER_TOTAL_CHARS) return null;
    messages.push({ role: item.role, content: item.content });
  }
  return messages;
}

function redactUpstreamSecrets(detail: string): string {
  // Strip bearer tokens, long hex/base64-ish secrets, and common api_key fields.
  return detail
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [redacted]")
    .replace(/(api[_-]?key|token|secret|authorization)\s*[:=]\s*["']?[^\s"',}]{8,}/gi, "$1=[redacted]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]");
}

function readJsonStringToken(text: string, quoteIdx: number): { value: string; nextIdx: number } {
  let cursor = quoteIdx + 1;
  let value = "";
  while (cursor < text.length) {
    const ch = text[cursor];
    if (ch === "\\") {
      const next = text[cursor + 1];
      if (next === undefined) return { value, nextIdx: text.length };
      // Decode JSON unicode escapes so truncated error text stays readable.
      if (next === "u" && cursor + 5 < text.length) {
        const hex = text.slice(cursor + 2, cursor + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          value += String.fromCharCode(parseInt(hex, 16));
          cursor += 6;
          continue;
        }
      }
      value += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next;
      cursor += 2;
      continue;
    }
    if (ch === '"') return { value, nextIdx: cursor + 1 };
    value += ch;
    cursor += 1;
  }
  return { value, nextIdx: cursor };
}

function skipWs(text: string, idx: number): number {
  while (idx < text.length && /\s/.test(text[idx])) idx += 1;
  return idx;
}

function extractTruncatedJsonError(text: string): string | null {
  // Match full JSON.parse priority in readUpstreamErrorDetail:
  // direct string error → error.message (plain object only) → top-level message →
  // last-resort entries inside an error array (string or object.message).
  let topError: string | null = null;
  let nestedErrorMsg: string | null = null;
  let topMessage: string | null = null;
  let arrayErrorFallback: string | null = null;
  let arrayErrorFromObject = false;
  let depth = 0;
  let inErrorObject = false;
  let errorDepth = 0;
  let inErrorArray = false;
  let errorArrayDepth = 0;
  let inMessageArray = false;
  let messageArrayDepth = 0;
  let lastKey: string | null = null;
  let expectKey = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      depth += 1;
      if (lastKey === "error" && depth === 2) {
        // Only direct error: { message } — not array element objects.
        // Full JSON.parse uses error.message only for plain objects.
        inErrorObject = true;
        errorDepth = depth;
      }
      // Objects inside error: [...] stay last-resort (arrayErrorFallback).
      lastKey = null;
      expectKey = true;
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (inErrorObject && depth === errorDepth) inErrorObject = false;
      depth = Math.max(0, depth - 1);
      lastKey = null;
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === "[") {
      depth += 1;
      if (lastKey === "error" && depth === 2) {
        inErrorArray = true;
        errorArrayDepth = depth;
      } else if (lastKey === "message" && depth === 2) {
        inMessageArray = true;
        messageArrayDepth = depth;
      }
      lastKey = null;
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === "]") {
      if (inErrorArray && depth === errorArrayDepth) inErrorArray = false;
      if (inMessageArray && depth === messageArrayDepth) inMessageArray = false;
      depth = Math.max(0, depth - 1);
      lastKey = null;
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === ",") {
      lastKey = null;
      expectKey = !(inErrorArray || inMessageArray || (depth > 1 && !inErrorObject));
      if (inErrorObject && depth === errorDepth) expectKey = true;
      i += 1;
      continue;
    }
    if (ch === '"') {
      const token = readJsonStringToken(text, i);
      i = token.nextIdx;
      const afterWs = skipWs(text, i);
      if (expectKey && text[afterWs] === ":") {
        lastKey = token.value;
        expectKey = false;
        i = afterWs + 1;
        continue;
      }
      const trimmed = token.value.trim().slice(0, 240);
      if (trimmed) {
        if (depth === 1 && lastKey === "error" && !inErrorArray && !topError) {
          topError = trimmed;
        } else if (inErrorObject && depth === errorDepth && lastKey === "message" && !nestedErrorMsg) {
          nestedErrorMsg = trimmed;
        } else if (depth === 1 && lastKey === "message" && !inMessageArray && !topMessage) {
          topMessage = trimmed;
        } else if (inErrorArray && depth === errorArrayDepth) {
          // String entry in error: [...] — do not overwrite a better object.message
          if (!arrayErrorFromObject) arrayErrorFallback = trimmed;
        } else if (inErrorArray && depth === errorArrayDepth + 1 && lastKey === "message") {
          // error: [{ message }] — prefer over bare strings; still below top-level message
          arrayErrorFallback = trimmed;
          arrayErrorFromObject = true;
        }
      }
      lastKey = null;
      continue;
    }
    i += 1;
  }

  return topError ?? nestedErrorMsg ?? topMessage ?? arrayErrorFallback;
}

async function readUpstreamErrorDetail(response: Response): Promise<string | null> {
  try {
    // Cap bytes before string work so a huge error body cannot balloon memory.
    const limit = 400;
    const reader = response.body?.getReader();
    let text = "";
    if (reader) {
      const decoder = new TextDecoder();
      let bytesRead = 0;
      while (bytesRead < limit) {
        const { done, value } = await reader.read();
        if (done) break;
        const remaining = limit - bytesRead;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        bytesRead += slice.byteLength;
        text += decoder.decode(slice, { stream: true });
        if (bytesRead >= limit) {
          try { await reader.cancel(); } catch { /* ignore */ }
          break;
        }
      }
      text += decoder.decode();
    } else {
      text = (await response.text()).slice(0, limit);
    }
    text = text.trim();
    if (!text) return null;
    let detail: string | null = null;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const err = parsed.error;
      if (typeof err === "string" && err.trim()) detail = err.trim().slice(0, 240);
      else if (err && typeof err === "object") {
        const msg = (err as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) detail = msg.trim().slice(0, 240);
      }
      if (!detail && typeof parsed.message === "string" && parsed.message.trim()) {
        detail = parsed.message.trim().slice(0, 240);
      }
    } catch {
      // Truncated JSON exceeding the 400-byte cap: match JSON.parse priority (error, error.message, top-level message).
      if (text.startsWith("{")) {
        detail = extractTruncatedJsonError(text);
      }
    }
    if (!detail) detail = text.slice(0, 240);
    return redactUpstreamSecrets(detail);
  } catch {
    return null;
  }
}

async function fetchValidatedUpstream(
  url: string,
  init: RequestInit,
  label: string,
  fallbackSuffix: string,
): Promise<{ response: Response } | { errorResponse: Response }> {
  let upstream: Response;
  try {
    upstream = await fetchUpstream(url, init);
  } catch {
    return {
      errorResponse: jsonResponse(502, {
        code: "PROVIDER_UNAVAILABLE",
        error: "The selected AI provider could not be reached. Check the endpoint and try again.",
      }),
    };
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    return {
      errorResponse: jsonResponse(502, {
        code: "PROVIDER_REDIRECT_BLOCKED",
        error: "Provider redirects are blocked for credential safety. Use the final HTTPS API endpoint.",
      }),
    };
  }

  if (!upstream.ok) {
    const status = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : upstream.status;
    const upstreamDetail = await readUpstreamErrorDetail(upstream);
    return {
      errorResponse: jsonResponse(status, {
        code: "PROVIDER_REQUEST_FAILED",
        error: upstreamDetail
          ? (label + " (HTTP " + upstream.status + "): " + upstreamDetail)
          : (label + " (HTTP " + upstream.status + "). " + fallbackSuffix),
        upstreamStatus: upstream.status,
      }),
    };
  }

  return { response: upstream };
}

async function fetchUpstream(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "manual" });
  } catch {
    throw new Error("PROVIDER_UNAVAILABLE");
  }
}

export async function handleProviderChatProxy(
  request: Request,
  payload: unknown,
): Promise<Response> {
  if (!isRecord(payload)) return jsonResponse(400, { code: "INVALID_PROVIDER_REQUEST", error: "Provider request body is invalid." });

  const providerId = providerIdFrom(payload.providerId);
  const apiKey = providerKeyFrom(request);
  const baseUrl = providerId ? resolveProviderBaseUrl(providerId, payload.baseUrl) : null;
  const model = typeof payload.model === "string" ? payload.model.trim() : "";
  const messages = validateMessages(payload.messages);

  if (!providerId) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Unknown or unsupported providerId.",
      field: "providerId",
    });
  }
  if (!apiKey) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Missing X-Provider-Key header.",
      field: "apiKey",
    });
  }
  if (!baseUrl) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "HTTPS base URL is required and must be a final API endpoint.",
      field: "baseUrl",
    });
  }
  if (!isValidProviderModelId(model)) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: isBannedProviderModelId(model)
        ? "This model id is not allowed."
        : "Model id format is invalid.",
      field: "model",
    });
  }
  if (!messages) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Chat messages must be a non-empty array of system/user/assistant strings within size limits.",
      field: "messages",
    });
  }

  const upstreamResult = await fetchValidatedUpstream(
    baseUrl + "/chat/completions",
    {
      method: "POST",
      headers: new Headers({
        ...Object.fromEntries(buildUpstreamHeaders(providerId, apiKey, "text/event-stream").entries()),
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        max_tokens: 4096,
      }),
      signal: request.signal,
    },
    "Provider request failed",
    "Check the API key, model and base URL.",
  );
  if ("errorResponse" in upstreamResult) return upstreamResult.errorResponse;
  const upstream = upstreamResult.response;

  const contentType = upstream.headers.get("Content-Type") ?? "";
  if (!upstream.body || !contentType.toLowerCase().includes("text/event-stream")) {
    await upstream.body?.cancel();
    return jsonResponse(502, {
      code: "PROVIDER_STREAM_UNAVAILABLE",
      error: "The selected provider did not return a compatible streaming response.",
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": contentType,
      "Cache-Control": "no-store, no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export type ModelCapability = "text" | "vision" | "tool";

function hasWord(values: unknown, needles: readonly string[]): boolean {
  if (!Array.isArray(values)) return false;
  return values.some(
    (item) => typeof item === "string" && needles.includes(item.trim().toLowerCase()),
  );
}

function extractModelCapabilities(item: Record<string, unknown>): ModelCapability[] | null {
  const tags = new Set<ModelCapability>();
  let sawMetadata = false;

  const architecture = isRecord(item.architecture) ? item.architecture : null;
  if (architecture) {
    if (Array.isArray(architecture.input_modalities)) {
      sawMetadata = true;
      if (hasWord(architecture.input_modalities, ["text"])) tags.add("text");
      if (hasWord(architecture.input_modalities, ["image", "vision"])) tags.add("vision");
    }
    if (typeof architecture.modality === "string" && architecture.modality.trim()) {
      sawMetadata = true;
      const lower = architecture.modality.toLowerCase();
      if (lower.includes("text")) tags.add("text");
      if (lower.includes("image") || lower.includes("vision")) tags.add("vision");
    }
  }

  for (const field of [item.input_modalities, item.modalities]) {
    if (Array.isArray(field)) {
      sawMetadata = true;
      if (hasWord(field, ["text"])) tags.add("text");
      if (hasWord(field, ["image", "vision"])) tags.add("vision");
    }
  }

  if (Array.isArray(item.supported_parameters)) {
    sawMetadata = true;
    if (hasWord(item.supported_parameters, ["tools", "tool_choice", "function_calling", "functions"])) {
      tags.add("tool");
    }
  }

  if (isRecord(item.capabilities)) {
    sawMetadata = true;
    if (item.capabilities.vision === true || item.capabilities.image === true) tags.add("vision");
    if (item.capabilities.tools === true || item.capabilities.tool_calling === true || item.capabilities.function_calling === true) {
      tags.add("tool");
    }
    if (item.capabilities.text === true) tags.add("text");
  }

  if (typeof item.supports_vision === "boolean") {
    sawMetadata = true;
    if (item.supports_vision) tags.add("vision");
  }
  if (typeof item.supports_tools === "boolean") {
    sawMetadata = true;
    if (item.supports_tools) tags.add("tool");
  }

  if (!sawMetadata) return null;
  if (tags.size === 0) tags.add("text");
  return (["text", "vision", "tool"] as const).filter((tag) => tags.has(tag));
}

function isCloudflareChatModel(item: Record<string, unknown>): boolean {
  const task = isRecord(item.task) ? item.task : null;
  const taskName = typeof task?.name === "string" ? task.name.trim().toLowerCase() : "";
  return taskName === "text generation";
}

function providerModelsUrl(providerId: ProviderId, baseUrl: string): string | null {
  if (providerId === "cloudflare") {
    const chatSuffix = "/ai/v1";
    if (!baseUrl.endsWith(chatSuffix)) return null;
    return baseUrl.slice(0, -chatSuffix.length) + "/ai/models/search?task=Text%20Generation";
  }
  return baseUrl + "/models";
}

export async function handleProviderModelsProxy(
  request: Request,
  payload: unknown,
): Promise<Response> {
  if (!isRecord(payload)) return jsonResponse(400, { code: "INVALID_PROVIDER_REQUEST", error: "Provider request body is invalid." });

  const providerId = providerIdFrom(payload.providerId);
  const apiKey = providerKeyFrom(request);
  const baseUrl = providerId ? resolveProviderBaseUrl(providerId, payload.baseUrl) : null;
  if (!providerId || !apiKey || !baseUrl) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Provider ID, HTTPS base URL or API key is invalid.",
    });
  }
  const modelsUrl = providerModelsUrl(providerId, baseUrl);
  if (!modelsUrl) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Cloudflare Workers AI base URL must end with /accounts/{ACCOUNT_ID}/ai/v1.",
    });
  }

  const upstreamResult = await fetchValidatedUpstream(
    modelsUrl,
    {
      method: "GET",
      headers: buildUpstreamHeaders(providerId, apiKey, "application/json"),
      signal: request.signal,
    },
    "Provider model list failed",
    "Check the API key and base URL.",
  );
  if ("errorResponse" in upstreamResult) return upstreamResult.errorResponse;
  const upstream = upstreamResult.response;

  let result: unknown;
  try {
    result = await upstream.json();
  } catch {
    return jsonResponse(502, {
      code: "INVALID_PROVIDER_MODELS",
      error: "Provider returned an invalid model list.",
    });
  }

  let rawItems: unknown[] | null = null;
  if (isRecord(result)) {
    if (providerId === "cloudflare") {
      if (Array.isArray(result.result)) rawItems = result.result;
      else if (Array.isArray(result.data)) rawItems = result.data;
    } else if (Array.isArray(result.data)) {
      rawItems = result.data;
    }
  }
  if (!rawItems) {
    return jsonResponse(502, {
      code: "INVALID_PROVIDER_MODELS",
      error: "Provider did not return a compatible /models response.",
    });
  }

  const byId = new Map<string, { id: string; capabilities?: ModelCapability[] }>();
  for (const rawItem of rawItems) {
    if (!isRecord(rawItem)) continue;
    if (providerId === "cloudflare" && !isCloudflareChatModel(rawItem)) continue;
    let id: unknown = rawItem.id;
    if (providerId === "cloudflare") {
      const name = typeof rawItem.name === "string" ? rawItem.name.trim() : "";
      if (name) {
        if (isBannedProviderModelId(name)) continue;
        if (isValidProviderModelId(name)) id = name;
        else if (!isValidProviderModelId(rawItem.id)) continue;
      }
    }
    if (!isValidProviderModelId(id) || byId.has(id as string)) continue;
    const capabilities = extractModelCapabilities(rawItem);
    byId.set(id as string, capabilities ? { id: id as string, capabilities } : { id: id as string });
  }

  const entries = [...byId.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 500);

  return jsonResponse(200, { data: entries });
}
