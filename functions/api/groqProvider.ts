const DEFAULT_GROQ_WHISPER_MODEL = "whisper-large-v3";
const DEFAULT_GROQ_CHAT_MODEL = "qwen/qwen3.8-27b";
const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
/** Groq-compatible Groq chat completions endpoint; the streaming shape matches OpenRouter's. */
export const GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";

/**
 * Resolve the configured Groq chat model. Kept in one place so the ordinary
 * chat route and the agentic route can never disagree about the model.
 */
/**
 * Server-side Groq key pool. The deployment may configure up to three Groq
 * keys (GROQ_API_KEY, GROQ_API_KEY_2, GROQ_API_KEY_3 in Cloudflare Worker
 * variables) so chat and voice transcription spread across independent
 * rate-limit buckets instead of exhausting one key.
 */
export interface GroqApiKeyEnv {
  GROQ_API_KEY?: string;
  GROQ_API_KEY_2?: string;
  GROQ_API_KEY_3?: string;
}

/** All configured Groq keys in declaration order, trimmed and de-duplicated. */
export function groqApiKeys(env: GroqApiKeyEnv): string[] {
  const keys: string[] = [];
  for (const candidate of [env.GROQ_API_KEY, env.GROQ_API_KEY_2, env.GROQ_API_KEY_3]) {
    const key = candidate?.trim() ?? "";
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

export function hasGroqApiKey(env: GroqApiKeyEnv): boolean {
  return groqApiKeys(env).length > 0;
}

let groqKeyCursor = 0;

/**
 * Configured Groq keys rotated by one position per call, so consecutive
 * requests (including the mobile chat chain's staggered attempts, which are
 * separate Worker requests) start from different keys. Callers that retry
 * walk the returned list, so a rate-limited key never blocks the others.
 */
export function rotatedGroqApiKeys(env: GroqApiKeyEnv): string[] {
  const keys = groqApiKeys(env);
  if (!keys.length) return keys;
  const start = groqKeyCursor % keys.length;
  groqKeyCursor += 1;
  return [...keys.slice(start), ...keys.slice(0, start)];
}

/** Single round-robin Groq key for call sites that pick exactly one key. */
export function nextGroqApiKey(env: GroqApiKeyEnv): string {
  return rotatedGroqApiKeys(env)[0] ?? "";
}

export function getGroqChatModel(configuredModel?: string): string {
  const candidate = configuredModel?.trim() || DEFAULT_GROQ_CHAT_MODEL;
  // GPT-named models are retired from every server default/env override:
  // fall back to the primary Groq Qwen model instead of ever using one.
  if (/gpt/i.test(candidate)) return DEFAULT_GROQ_CHAT_MODEL;
  return /^[a-zA-Z0-9._/-]{1,120}$/.test(candidate)
    ? candidate
    : DEFAULT_GROQ_CHAT_MODEL;
}


const GROQ_AUDIO_MIME_TYPES: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  m4a: "audio/m4a",
  ogg: "audio/ogg",
  webm: "audio/webm",
  aac: "audio/aac",
};

export type GroqAudioTranscriptionResult =
  | { ok: true; text: string; model: string }
  | { ok: false; status: number; model: string };

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Transcribe base64-encoded audio via Groq's Whisper Large-V3 endpoint.
 */
export async function transcribeAudioWithGroq(options: {
  apiKey: string;
  audioBase64: string;
  format: string;
  lang?: string;
  transcriptionPrompt?: string;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<GroqAudioTranscriptionResult> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    return { ok: false, status: 400, model: DEFAULT_GROQ_WHISPER_MODEL };
  }

  const format = options.format.toLowerCase();
  const mimeType = GROQ_AUDIO_MIME_TYPES[format] || "application/octet-stream";
  const audioBytes = base64ToUint8Array(options.audioBase64);
  const audioBlob = new Blob([audioBytes.buffer as ArrayBuffer], { type: mimeType });

  const formData = new FormData();
  formData.append("file", audioBlob, `audio.${format}`);
  formData.append("model", DEFAULT_GROQ_WHISPER_MODEL);
  formData.append("response_format", "json");
  formData.append("temperature", "0");
  if (options.lang) formData.append("language", options.lang);
  if (options.transcriptionPrompt) formData.append("prompt", options.transcriptionPrompt);

  const fetcher = options.fetcher ?? fetch;
  const response = await fetcher(GROQ_TRANSCRIBE_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: formData,
    signal: options.signal,
  });

  if (!response.ok) {
    return { ok: false, status: response.status, model: DEFAULT_GROQ_WHISPER_MODEL };
  }

  const result = (await response.json()) as { text?: unknown };
  const text = typeof result.text === "string" ? result.text.trim() : "";
  if (!text) {
    return { ok: false, status: 502, model: DEFAULT_GROQ_WHISPER_MODEL };
  }
  return { ok: true, text, model: DEFAULT_GROQ_WHISPER_MODEL };
}
