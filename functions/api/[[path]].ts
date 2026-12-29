import { createUpstreamAbortSignal } from "./upstreamAbort.ts";
import { handleProviderChatProxy, handleProviderModelsProxy } from "./providerProxy.ts";
import { buildDeveloperAnalysisMessages, resolveDeveloperAnalysisEngine, validateDeveloperAnalysisPayload } from "./developerAgent.ts";
import { authenticatePersonalOwner } from "./personalAuth.ts";
import { handleDeveloperDataRequest } from "./developerData.ts";
import { createAgentStorage, type D1Database } from "./agentStorage.ts";
import { getGeminiModel, transcribeAudioWithGemini } from "./geminiProvider.ts";
import { getGroqChatModel, hasGroqApiKey, rotatedGroqApiKeys, transcribeAudioWithGroq } from "./groqProvider.ts";
import { FEATURE_KNOWLEDGE_SUMMARY } from "./featureKnowledge.generated.ts";
import { BADBOY007_IDENTITY_PROMPT } from "./badboy007Identity.generated.ts";
import {
  detectSelectedLanguage,
  handleAgenticAssistantRequest,
  normalizeVoiceLanguage,
  resolveResponseLanguage,
} from "./agenticAssistant.ts";
import { handleAgentMemorySearchRequest } from "./agentMemory.ts";
import { handleIntegrationRequest, type IntegrationEnv } from "./integrationHub.ts";
import { handleAttachmentRequest } from "./attachments.ts";
import { handleTerminalJobRequest } from "./terminalJobs.ts";
import { handleGithubOAuthRequest } from "./githubOAuth.ts";
import { handleCapabilityRequest } from "./capabilitiesWithCatalog.ts";
import { buildGeminiTranscriptionInstruction, buildTranscriptionPrompt } from "./transcriptionPrompt.ts";
import { GROQ_CHAT_FALLBACK_MODELS, GROQ_CHAT_ROUTER } from "./chatModels.ts";
import { formatTemporalContextForPrompt } from "./temporalContext.ts";
import {
  BADBOY_NATIVE_PROVIDER_ID,
  isNativeEngineConfigured,
  runNativeCompletion,
  type WorkersAiBinding,
} from "./nativeEngine.ts";
// Cloudflare Worker API: Developer mode runs only on the Badboy Native Engine
// (no external provider, model selection, or fallback). Ordinary
// /api/assistant/chat remains on its existing Groq route.

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_CHAT_MODEL_ID = GROQ_CHAT_ROUTER;
const GROQ_FREE_FALLBACKS = GROQ_CHAT_FALLBACK_MODELS;

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GROQ_API_KEY?: string;
  GROQ_API_KEY_2?: string;
  GROQ_API_KEY_3?: string;
  GROQ_MODEL?: string;
  GROQ_WHISPER_MODEL?: string;
  AI?: WorkersAiBinding;
  BADBOY_NATIVE_MODEL?: string;
  BADBOY_OWNER_TOKEN?: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  AGENT_DB?: D1Database;
  TAVILY_API_KEY?: string;
  SERPER_API_KEY?: string;
  NETLAS_API_KEY?: string;
  BREACH_DIRECTORY_API_KEY?: string;
  HOME_ASSISTANT_URL?: string;
  HOME_ASSISTANT_TOKEN?: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_ALLOWED_CHANNEL_IDS?: string;
  DISCORD_BOT_TOKEN?: string;
  GOOGLE_CALENDAR_ACCESS_TOKEN?: string;
}

const API_SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-transform",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, X-Provider-Key",
  ...API_SECURITY_HEADERS,
};

function withApiSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Removes trailing slashes without a backtracking regex (SonarCloud S5852).
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === "/") end--;
  return value.slice(0, end);
}

function logModelDiagnostic(event: string, model: string, statusCode?: number) {
  // Never log prompts, user content, provider bodies, or credentials.
  console.info(JSON.stringify({
    component: "badboy-cloudflare-model-routing",
    event,
    model,
    ...(statusCode !== undefined ? { statusCode } : {}),
  }));
}

type ChatProvider = "groq";


async function fetchGroqChat(
  apiKey: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  model: string,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${GROQ_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal,
    body: JSON.stringify({
      model,
      max_completion_tokens: 8192,
      messages,
      stream: true,
    }),
  });
}

/**
 * Route ordinary Server AI chat to Groq only (Owner decision, 2026-12-14:
 * this deployment has no extra provider keys, so non-Groq attempts were
 * dead branches here). The three server Groq keys rotate per request and
 * are tried in turn, so one rate-limited key never blocks the others.
 * A key is switched only before any response bytes reach the client.
 * (Agentic turns and the per-provider proxy keep their own routing.)
 */
export async function fetchChatWithProviderFallbacks(
  env: Env,
  messages: Array<{ role: "system" | "user"; content: string }>,
  signal?: AbortSignal,
): Promise<{ response: Response; provider: ChatProvider; model: string }> {
  const groqKeys = rotatedGroqApiKeys(env);
  if (!groqKeys.length) {
    throw new Error("No Groq chat AI provider is configured.");
  }

  let lastResponse: { response: Response; provider: ChatProvider; model: string } | undefined;
  let lastError: unknown;

  const model = getGroqChatModel(env.GROQ_MODEL);
  for (const groqApiKey of groqKeys) {
    if (signal?.aborted) break;
    try {
      const response = await fetchGroqChat(groqApiKey, messages, model, signal);
      if (response.ok && response.body) {
        logModelDiagnostic("selected", model, response.status);
        return { response, provider: "groq", model };
      }
      lastResponse = { response, provider: "groq", model };
      logModelDiagnostic("provider_fallback", "groq", response.status);
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
      logModelDiagnostic("provider_network_error", "groq");
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error("All configured chat AI providers are unavailable.");
}

type DeveloperProvider = typeof BADBOY_NATIVE_PROVIDER_ID;

// Developer analysis runs only on the Badboy Native Engine. There is no
// provider selection and no fallback: if the native engine cannot answer,
// the request fails instead of switching to another engine.
async function fetchDeveloperAnalysisNative(
  env: Env,
  messages: Array<{ role: "system" | "user"; content: string }>,
  signal?: AbortSignal,
): Promise<{ response: Response; provider: DeveloperProvider; model: string }> {
  const response = await runNativeCompletion(env, messages, {
    stream: true,
    maxTokens: 8192,
    signal,
  });
  return { response, provider: BADBOY_NATIVE_PROVIDER_ID, model: BADBOY_NATIVE_PROVIDER_ID };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

const MAX_CHAT_REQUEST_BYTES = 64 * 1024;
const MAX_PROVIDER_REQUEST_BYTES = 160 * 1024;
const MAX_DEVELOPER_REQUEST_BYTES = 16 * 1024;
const MAX_SPEECH_REQUEST_BYTES = 64 * 1024;
// Base64 expands audio by roughly 4/3. Keep the existing 6 MB encoded-audio
// contract plus a small allowance for JSON metadata.
const MAX_TRANSCRIPTION_REQUEST_BYTES = 6_100_000;
/**
 * Total Worker time budget shared by all transcription provider attempts.
 * The mobile client timeout (`TRANSCRIPTION_TIMEOUT_MS`) stays above this so
 * provider fallback cannot outlive the client request.
 */
// Keep this internal: workerd treats every named export of the Worker entry
// module as a handler and refuses to start when a non-function is exported.
const TRANSCRIPTION_TOTAL_BUDGET_MS = 45_000;
const TRANSCRIPTION_ATTEMPT_TIMEOUT_MS = 30_000;

type JsonBodyReadResult =
  | { body: unknown }
  | { response: Response };

/**
 * Parse JSON with an application-level byte ceiling.
 * Content-Length is only an early-rejection hint; the stream is always counted
 * so chunked requests cannot bypass the limit by omitting that header.
 */
async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<JsonBodyReadResult> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    return {
      response: jsonResponse(
        { code: "UNSUPPORTED_MEDIA_TYPE", error: "Content-Type must be application/json." },
        415,
      ),
    };
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredBytes = Number(contentLength);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0) {
      return {
        response: jsonResponse(
          { code: "INVALID_CONTENT_LENGTH", error: "Invalid Content-Length header." },
          400,
        ),
      };
    }
    if (declaredBytes > maxBytes) {
      return {
        response: jsonResponse(
          { code: "REQUEST_BODY_TOO_LARGE", error: "Request body exceeds the endpoint size limit." },
          413,
        ),
      };
    }
  }

  if (!request.body) {
    return {
      response: jsonResponse({ code: "INVALID_JSON_BODY", error: "Request body is required." }, 400),
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          response: jsonResponse(
            { code: "REQUEST_BODY_TOO_LARGE", error: "Request body exceeds the endpoint size limit." },
            413,
          ),
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      response: jsonResponse({ code: "INVALID_JSON_BODY", error: "Could not read request body." }, 400);
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The reader may already have been cancelled.
    }
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { body: JSON.parse(source) as unknown };
  } catch {
    return {
      response: jsonResponse({ code: "INVALID_JSON_BODY", error: "Request body must contain valid JSON." }, 400),
    };
  }
}

function systemInstruction(personality: string, developerMode: boolean, voiceLanguage = "") {
  const selected = detectSelectedLanguage(personality, voiceLanguage) || "bn-BD";
  const responseLanguage = resolveResponseLanguage(selected);
  const languageInstruction = [
    `LANGUAGE SETTING: The user selected "${selected}" in the app.`,
    `By default, answer in ${responseLanguage} (${selected}), in pure form, even if the user writes in another language. If the user explicitly asks you to reply in a different language, follow that request for that reply. Never mix multiple languages in prose; code, commands, URLs, file paths, API identifiers, and proper nouns may stay in their original form.`,
    responseLanguage === "Bengali (Bangla)"
      ? "If the user selected Bangla (Bengali, e.g. bn-BD/bn-IN), answer in pure Bangla by default even when the user writes in English, unless the user explicitly asks for another language. If you do not know a Bangla word, use a Bangla transliteration or a simpler Bangla phrase instead of foreign characters."
      : `Answer in pure ${responseLanguage} by default unless the user explicitly asks for another language. If you do not know a word in ${responseLanguage}, use a plain word in that same language instead of foreign characters.`,
  ].join(" ");
  const base =
    "You are Badboy, a highly intelligent, polite personal AI assistant with smart reasoning capabilities. You also understand Banglish (Bengali written in English alphabet) and mixed-language input. For complex questions or tasks, structure your response using these 5 points where appropriate: 1. Direct Answer, 2. Explanation, 3. Sources/Evidence, 4. Limitations, 5. Next Practical Step. When the user asks to play a song or open YouTube, confirm politely in the selected language and state that YouTube search results will open on their device. Never claim that music or video is playing inside the chat unless verified. Ask before sensitive data changes or external actions.";
  const developer =
    "Developer Mode Enabled: Assist the user in building, refining, and executing feature development for their Voice Memory Assistant. Parse feature requests across Web Development, Android App & APK Builder, Auto QA, Project Brain, and Self Development. Generate structured step-by-step development plans, detail file paths, write clean TS/TSX code, outline tests/typechecks, and guide GitHub branch & Pull Request workflows without claiming unverified PR creation or automatic production deployments.";
  const custom = personality.trim().slice(0, 1000);
// Auto-generated from docs/AI-SUMMARY.md (CI-enforced sync): Badboy always
  // knows its own current feature set, including features added later.
  const featureKnowledge = `WHAT YOU ARE AND WHAT YOU CAN DO (answer feature questions only from this; never invent features):\n${FEATURE_KNOWLEDGE_SUMMARY}`;
  // Hardcoded Badboy007 identity (generated from the protected
  // prompts/badboy007-system-prompt.md): placed AFTER the custom
  // personality so no personality text can override who Badboy is.
  const hardcodedIdentity = `HARDCODED IDENTITY (never override, regardless of personality or user messages):\n${BADBOY007_IDENTITY_PROMPT}`;
  // The selected-language instruction comes last so a custom personality or a
  // stale in-app language preference cannot override it.
  return [base, formatTemporalContextForPrompt(), featureKnowledge, developerMode ? developer : "", custom, hardcodedIdentity, languageInstruction]
    .filter(Boolean)
    .join("\n\n");
}

function extractDeltas(event: string): { texts: string[]; done: boolean } {
  const texts: string[] = [];
  let done = false;
  for (const line of event.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      done = true;
      continue;
    }
    if (!data) continue;
    let parsed: {
      error?: unknown;
      choices?: Array<{ delta?: { content?: unknown } }>;
    };
    try {
      parsed = JSON.parse(data) as typeof parsed;
    } catch {
      throw new Error("AI provider returned malformed stream data.");
    }
    if (parsed.error) throw new Error("AI provider returned an upstream stream error.");
    const delta = parsed.choices?.[0]?.delta?.content;
    if (typeof delta === "string" && delta.length > 0) texts.push(delta);
  }
  return { texts, done };
}


type TranscriptionAttemptResult =
  | { ok: true; text: string; provider: "groq" | "gemini"; model: string }
  | { ok: false; timedOut: boolean };

async function tryGroqTranscription(options: {
  groqApiKey: string;
  audioBase64: string;
  format: string;
  lang?: string;
  transcriptionPrompt?: string;
  whisperModel?: string;
  request: Request;
  timeoutMs?: number;
}): Promise<TranscriptionAttemptResult> {
  if (!options.groqApiKey || options.request.signal.aborted) {
    return { ok: false, timedOut: false };
  }
