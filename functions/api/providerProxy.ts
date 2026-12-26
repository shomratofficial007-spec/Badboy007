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

interface JsonFrame {
  kind: "obj" | "arr";
  key: string | null;
  expectKey: boolean;
}

interface TruncatedErrorMatches {
  topError: string | null;
  nestedErrorMsg: string | null;
  topMessage: string | null;
  arrayObjMsg: string | null;
  arrayStr: string | null;
}

function recordTruncatedErrorValue(
  stack: readonly JsonFrame[],
  raw: string,
  matches: TruncatedErrorMatches,
): void {
  const value = raw.trim().slice(0, 240);
  if (!value || stack[0]?.kind !== "obj") return;

  const rootKey = stack[0].key;
  if (stack.length === 1) {
    if (rootKey === "error") matches.topError ??= value;
    else if (rootKey === "message") matches.topMessage ??= value;
    return;
  }

  if (rootKey !== "error") return;
  const second = stack[1];
  if (stack.length === 2) {
    if (second.kind === "obj" && second.key === "message") matches.nestedErrorMsg ??= value;
    else if (second.kind === "arr") matches.arrayStr = value;
    return;
  }

  const third = stack[2];
  if (stack.length === 3 && second.kind === "arr" && third.kind === "obj" && third.key === "message") {
    matches.arrayObjMsg = value;
  }
}

function popJsonFrame(stack: JsonFrame[], expectedKind: "obj" | "arr"): void {
  const top = stack[stack.length - 1];
  if (!top || top.kind !== expectedKind) return;
  stack.pop();
  const parent = stack[stack.length - 1];
  if (parent && parent.kind === "obj") parent.key = null;
}

function consumeJsonQuoted(
  text: string,
  quoteIdx: number,
  stack: JsonFrame[],
  matches: TruncatedErrorMatches,
): number {
  const top = stack[stack.length - 1];
  const token = readJsonStringToken(text, quoteIdx);
  if (top.kind === "obj" && top.expectKey) {
    const afterWs = skipWs(text, token.nextIdx);
    if (text[afterWs] === ":") {
      top.key = token.value;
      top.expectKey = false;
      return afterWs + 1;
    }
  }
  recordTruncatedErrorValue(stack, token.value, matches);
  if (top.kind === "obj") top.key = null;
  return token.nextIdx;
}

function extractTruncatedJsonError(text: string): string | null {
  // Match full JSON.parse priority in readUpstreamErrorDetail:
  // direct string error → error.message (plain object only) → top-level message →
  // last-resort entries inside an error array (object.message preferred over bare strings).
  const matches: TruncatedErrorMatches = {
    topError: null,
    nestedErrorMsg: null,
    topMessage: null,
    arrayObjMsg: null,
    arrayStr: null,
  };
  const stack: JsonFrame[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      stack.push({ kind: "obj", key: null, expectKey: true });
    } else if (ch === "[") {
      stack.push({ kind: "arr", key: null, expectKey: false });
    } else if (ch === "}" || ch === "]") {
      popJsonFrame(stack, ch === "}" ? "obj" : "arr");
    } else if (ch === ",") {
      const top = stack[stack.length - 1];
      if (top && top.kind === "obj") {
        top.key = null;
        top.expectKey = true;
      }
    } else if (ch === '"' && stack.length > 0) {
      i = consumeJsonQuoted(text, i, stack, matches);
      continue;
    }
    i += 1;
  }

  return (
    matches.topError ??
    matches.nestedErrorMsg ??
    matches.topMessage ??
    matches.arrayObjMsg ??
    matches.arrayStr
  );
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
