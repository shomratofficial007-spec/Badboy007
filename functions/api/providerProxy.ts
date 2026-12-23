import {
  isBannedProviderModelId,
  isValidProviderModelId,
} from "./providerModelPolicy.ts";

type ProviderId = "groq" | "openrouter" | "gemini" | "together" | "cerebras" | "sambanova" | "mistral" | "cloudflare" | "cohere" | "nvidia" | "custom";
type ChatRole = "system" | "user" | "assistant";

type ChatMessage = {
  role: ChatRole;
  content: string;
};

const PROVIDER_BASE_URLS: Record<Exclude<ProviderId, "custom">, string> = {
  openrouter: "https://openrouter.ai/api/v1",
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
    value === "openrouter" ||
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
  if (providerId === "openrouter") {
    headers.set("HTTP-Referer", "https://badboy-vs-versel-ai.app");
    headers.set("X-Title", "Badboy AI");
  }
  return headers;
}

function validateMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) return null;

  let totalCharacters = 0;
  const messages: ChatMessage[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    if (item.role !== "system" && item.role !== "user" && item.role !== "assistant") return null;
    if (typeof item.content !== "string" || item.content.length > 12000) return null;
    totalCharacters += item.content.length;
    if (totalCharacters > 48000) return null;
    messages.push({ role: item.role, content: item.content });
  }
  return messages;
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

  if (!providerId || !apiKey || !baseUrl || !isValidProviderModelId(model) || !messages) {
    return jsonResponse(400, {
      code: "INVALID_PROVIDER_REQUEST",
      error: "Provider ID, HTTPS base URL, API key, model or chat messages are invalid.",
    });
  }

  let upstream: Response;
  try {
    upstream = await fetchUpstream(baseUrl + "/chat/completions", {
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
    });
  } catch {
    return jsonResponse(502, {
      code: "PROVIDER_UNAVAILABLE",
      error: "The selected AI provider could not be reached. Check the endpoint and try again.",
    });
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    return jsonResponse(502, {
      code: "PROVIDER_REDIRECT_BLOCKED",
      error: "Provider redirects are blocked for credential safety. Use the final HTTPS API endpoint.",
    });
  }

  if (!upstream.ok) {
    const status = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : upstream.status;
    await upstream.body?.cancel();
    return jsonResponse(status, {
      code: "PROVIDER_REQUEST_FAILED",
      error: "Provider request failed (HTTP " + upstream.status + "). Check the API key, model and base URL.",
    });
  }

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

  let upstream: Response;
  try {
    upstream = await fetchUpstream(modelsUrl, {
      method: "GET",
      headers: buildUpstreamHeaders(providerId, apiKey, "application/json"),
      signal: request.signal,
    });
  } catch {
    return jsonResponse(502, {
      code: "PROVIDER_UNAVAILABLE",
      error: "The selected AI provider could not be reached. Check the endpoint and try again.",
    });
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    return jsonResponse(502, {
      code: "PROVIDER_REDIRECT_BLOCKED",
      error: "Provider redirects are blocked for credential safety. Use the final HTTPS API endpoint.",
    });
  }

  if (!upstream.ok) {
    const status = upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : upstream.status;
    await upstream.body?.cancel();
    return jsonResponse(status, {
      code: "PROVIDER_REQUEST_FAILED",
      error: "Provider model list failed (HTTP " + upstream.status + "). Check the API key and base URL.",
    });
  }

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
    if (!isValidProviderModelId(id) || byId.has(id)) continue;
    const capabilities = extractModelCapabilities(rawItem);
    byId.set(id, capabilities ? { id, capabilities } : { id });
  }

  const entries = [...byId.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, 500);

  return jsonResponse(200, { data: entries });
}
