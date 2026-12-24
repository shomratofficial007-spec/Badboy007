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

function providerKeyFrom(request: Request): string | null {
  const key = request.headers.get("X-Provider-Key")?.trim() ?? "";
  return key && key.length <= 4096 && !/[\r\n]/.test(key) ? key : null;
}

function resolveProviderBaseUrl(providerId: ProviderId, value: unknown): string | null {
  if (providerId === "custom" || providerId === "cloudflare") {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const url = new URL(value.trim());
      if (url.protocol !== "https:") return null;
      if (url.username || url.password || url.search || url.hash) return null;
      return url.origin + url.pathname.replace(/\/+$/, "");
    } catch {
      return null;
    }
  }
  return PROVIDER_BASE_URLS[providerId] || null;
}

function buildUpstreamHeaders(providerId: ProviderId, apiKey: string, accept: string): HeadersInit {
  const headers: Record<string, string> = {
    Accept: accept,
    Authorization: "Bearer " + apiKey,
  };
  if (providerId === "cloudflare") {
    // Cloudflare Workers AI uses the account token as Bearer as well.
  }
  return headers;
}

const MAX_PROVIDER_CHAT_MESSAGES = 12;
const MAX_PROVIDER_MESSAGE_CHARS = 12_000;
const MAX_PROVIDER_TOTAL_CHARS = 48_000;

function validateMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length < 1) return null;

  // Keep the most recent messages when the client overshoots the cap.
  // Rejecting with a bare 400 previously looked like a provider outage.
  const source = value.length > MAX_PROVIDER_CHAT_MESSAGES
    ? value.slice(-MAX_PROVIDER_CHAT_MESSAGES)
    : value;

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

/** Read a short, safe upstream error snippet for client debugging. Never includes secrets. */
async function readUpstreamErrorDetail(response: Response): Promise<string | null> {
  try {
    const text = (await response.text()).slice(0, 400).trim();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const err = parsed.error;
      if (typeof err === "string" && err.trim()) return err.trim().slice(0, 240);
      if (err && typeof err === "object") {
        const msg = (err as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 240);
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim().slice(0, 240);
      }
    } catch {
      /* plain text body */
    }
    return text.slice(0, 240);
  } catch {
    return null;
  }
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

  let upstream: Response;
  try {
    upstream = await fetchUpstream(baseUrl + "/chat/completions", {
      method: "POST",
      headers: {
        ...buildUpstreamHeaders(providerId, apiKey, "text/event-stream"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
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
    const upstreamDetail = await readUpstreamErrorDetail(upstream);
    return jsonResponse(status, {
      code: "PROVIDER_REQUEST_FAILED",
      error: upstreamDetail
        ? ("Provider request failed (HTTP " + upstream.status + "): " + upstreamDetail)
        : ("Provider request failed (HTTP " + upstream.status + "). Check the API key, model and base URL."),
      upstreamStatus: upstream.status,
    });
  }

  const contentType = upstream.headers.get("Content-Type") ?? "";
  if (!upstream.body || !contentType.toLowerCase().includes("text/event-stream")) {
    await upstream.body?.cancel();
    return jsonResponse(502, {
      code: "PROVIDER_STREAM_UNAVAILABLE",
      error: "Provider did not return a streaming chat response.",
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function providerModelsUrl(providerId: ProviderId, baseUrl: string): string | null {
  if (providerId === "cloudflare") {
    // Workers AI model search lives under /ai/models/search, not /ai/v1/models.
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
    const upstreamDetail = await readUpstreamErrorDetail(upstream);
    return jsonResponse(status, {
      code: "PROVIDER_REQUEST_FAILED",
      error: upstreamDetail
        ? ("Provider model list failed (HTTP " + upstream.status + "): " + upstreamDetail)
        : ("Provider model list failed (HTTP " + upstream.status + "). Check the API key and base URL."),
      upstreamStatus: upstream.status,
    });
  }

  let result: unknown;
  try {
    result = await upstream.json();
  } catch {
    return jsonResponse(502, {
      code: "INVALID_PROVIDER_MODELS",
      error: "Provider returned a non-JSON models payload.",
    });
  }

  // Normalize to { data: [{ id, ... }] } shape expected by the mobile client.
  if (providerId === "cloudflare" && isRecord(result) && Array.isArray(result.result)) {
    result = {
      data: result.result
        .map((item) => {
          if (!isRecord(item)) return null;
          const id = typeof item.name === "string" ? item.name : typeof item.id === "string" ? item.id : "";
          return id ? { id } : null;
        })
        .filter(Boolean),
    };
  }

  if (!isRecord(result) || !Array.isArray(result.data)) {
    return jsonResponse(502, {
      code: "INVALID_PROVIDER_MODELS",
      error: "Provider models payload is missing a data array.",
    });
  }

  const data = result.data
    .map((item) => {
      if (!isRecord(item)) return null;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id || !isValidProviderModelId(id)) return null;
      return { id };
    })
    .filter(Boolean)
    .slice(0, 500);

  return jsonResponse(200, { data });
}
