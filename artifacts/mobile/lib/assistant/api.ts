import { fetch as expoFetch } from 'expo/fetch';
import { buildMobileAutoSkillsPrompt } from './autoSkills';
import * as FileSystem from 'expo-file-system/legacy';
import type { AssistantSettings, ChatAttachmentReference } from '@/lib/assistant/types';
import { getTranscriptionLanguageCode } from './transcriptionLanguage';
import { getOwnerToken } from './ownerAuth';
import { AI_PROVIDER_PRESETS, getLocalOmniRouteApiKey, getProviderApiKey, normalizeProviderBaseUrl, type AIProviderId, type AIProviderPreset } from './providerSettings';
import { evaluateSafeExpression, isSupportedGroqFallbackModel, LocalAgenticWorkflowError, normalizeLocalOmniRouteBaseUrl, runLocalAgenticWorkflow, type LocalAgentCompletion, type LocalAgentMessage, type LocalAgentStage } from './localOmniRouteCore';

// This repository deploys its own Worker; do not send native APK traffic to the
// unrelated legacy Voice-Memory-Assistant Worker.
import { apiUrl, requestOwnerJson } from "./ownerJsonRequest";
import { DEFAULT_AGENT_PLUGIN_IDS, type AgentPluginId } from "./pluginCatalog";
import { buildDeviceClock, formatDeviceClockForPrompt } from "./liveClock";
import { buildLanguageInstruction } from "./languagePolicy";
async function ownerAuthorizationHeader(): Promise<string> {
  const token = await getOwnerToken();
  if (!token) {
    throw new Error('Owner login is required. Enter your Badboy Owner Token to continue.');
  }
  return `Bearer ${token}`;
}

type ChatHistoryItem = { role: 'user' | 'assistant'; content: string };

/** User-visible cancellation error for an aborted chat generation. */
function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) return reason;
  const error = new Error(typeof reason === 'string' && reason ? reason : 'Generation stopped.');
  error.name = 'AbortError';
  return error;
}

/** Stop before/after a tool step when the composer Stop button was pressed. */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError(signal.reason);
}

/** Link caller cancellation (e.g. Stop button) to a locally-owned AbortController. */
function linkAbortSignals(signals: Array<AbortSignal | null | undefined>): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  const cleanups: Array<() => void> = [];
  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort);
    cleanups.push(() => signal.removeEventListener('abort', onAbort));
  }
  return {
    controller,
    cleanup: () => {
      for (const cleanup of cleanups) cleanup();
    },
  };
}

export interface AgenticAttachmentInput {
  reference: ChatAttachmentReference;
  base64?: string;
  text?: string;
}

export type AgentRouteStatus = {
  route: 'local' | 'free-fallback' | 'worker';
  reason?: string;
  provider?: string;
};

export type AgentStageStatus = { stage: LocalAgentStage; status: 'started' | 'completed' | 'failed' };

/** Delete an owner-scoped attachment that is still pending in the composer. */
export async function deleteAttachment(id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Attachment reference is invalid.');
  const response = await expoFetch(apiUrl('/attachments/' + id), {
    method: 'DELETE',
    headers: { Accept: 'application/json', Authorization: await ownerAuthorizationHeader() },
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? 'Attachment could not be deleted (HTTP ' + response.status + ').');
}


function encodeAttachmentBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1] : 0;
    const c = hasC ? bytes[index + 2] : 0;
    output += alphabet[a >> 2];
    output += alphabet[((a & 3) << 4) | (b >> 4)];
    output += hasB ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
    output += hasC ? alphabet[c & 63] : '=';
  }
  return output;
}

export async function downloadAgentAttachment(reference: ChatAttachmentReference | string): Promise<AgenticAttachmentInput> {
  const id = typeof reference === 'string' ? reference : reference.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Attachment reference is invalid.');
  const response = await expoFetch(apiUrl('/attachments/' + id), {
    method: 'GET',
    headers: { Accept: '*/*', Authorization: await ownerAuthorizationHeader() },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? 'Private attachment could not be loaded (HTTP ' + response.status + ').');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const mimeType = response.headers.get('content-type') || (typeof reference === 'string' ? '' : reference.mimeType);
  const disposition = response.headers.get('content-disposition') ?? '';
  const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  let decodedName = 'attachment';
  if (encodedName) {
    try {
      decodedName = decodeURIComponent(encodedName);
    } catch {
      // A malformed filename header must not prevent otherwise valid file content from loading.
      decodedName = 'attachment';
    }
  }
  const name = typeof reference === 'string' ? decodedName : reference.name;
  const metadata: ChatAttachmentReference = { id, name, mimeType, size: typeof reference === 'string' ? bytes.byteLength : reference.size };
  if (mimeType.startsWith('image/')) return { reference: metadata, base64: encodeAttachmentBase64(bytes) };
  if (mimeType === 'text/plain' || mimeType === 'text/markdown' || mimeType === 'text/csv' || mimeType === 'application/json') {
    return { reference: metadata, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).slice(0, 20_000) };
  }
  throw new Error('এই attachment format Local OmniRoute-এর জন্য সমর্থিত নয়।');
}

export interface WorkerStreamTimeouts {
  /** Maximum silence before the first byte arrives. */
  firstEventMs?: number;
  /** Maximum silence between later stream chunks. */
  idleMs?: number;
  /** Hard limit for the complete stream, including provider/tool work. */
  totalMs?: number;
}

export interface ProviderStreamTimeouts {
  /** Maximum wait for the first visible token. */
  firstTokenMs?: number;
  /** Maximum silence between later stream chunks. */
  idleMs?: number;
  /** Hard ceiling for the entire stream (connect + first token + body). */
  totalMs?: number;
}

const DEFAULT_WORKER_STREAM_TIMEOUTS: Required<WorkerStreamTimeouts> = {
  // Agent turns may plan or run tools before the first visible token. Idle
  // detection catches a dead socket; the total ceiling must not cut a healthy
  // multi-agent run that keeps making progress.
  firstEventMs: 30_000,
  idleMs: 45_000,
  totalMs: 300_000,
};

const DEFAULT_PROVIDER_FIRST_TOKEN_MS = 5_000;
const DEFAULT_PROVIDER_IDLE_MS = 45_000;
const DEFAULT_PROVIDER_TOTAL_MS = 120_000;

interface StreamReadDeadlines {
  firstMs?: number;
  idleMs?: number;
  totalMs?: number;
}

/** Bounded read with optional first-chunk, idle and total deadlines. */
async function readStreamChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  receivedAny: boolean,
  startedAt: number,
  deadlines: StreamReadDeadlines,
  messages: { first: string; idle: string; total?: string },
  signal?: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal?.aborted) throw createAbortError(signal.reason);
  const totalRemainingMs = deadlines.totalMs === undefined ? undefined : deadlines.totalMs - (Date.now() - startedAt);
  if (totalRemainingMs !== undefined && totalRemainingMs <= 0) {
    throw new Error(messages.total ?? messages.idle);
  }
  const silenceMs = receivedAny ? deadlines.idleMs : deadlines.firstMs;
  if (silenceMs === undefined && totalRemainingMs === undefined && !signal) return reader.read();
  const timeoutMs = totalRemainingMs === undefined
    ? silenceMs
    : Math.min(silenceMs ?? totalRemainingMs, totalRemainingMs);
  type Outcome =
    | { kind: 'read'; value: ReadableStreamReadResult<Uint8Array> }
    | { kind: 'timeout' }
    | { kind: 'abort'; error: Error };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortListener: (() => void) | null = null;
  const outcomes: Array<Promise<Outcome>> = [
    reader.read().then((value) => ({ kind: 'read' as const, value })),
  ];
  if (timeoutMs !== undefined) {
    outcomes.push(new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), Math.max(1, timeoutMs));
    }));
  }
  if (signal) {
    outcomes.push(new Promise<Outcome>((resolve) => {
      abortListener = () => resolve({ kind: 'abort', error: createAbortError(signal.reason) });
      if (signal.aborted) abortListener();
      else signal.addEventListener('abort', abortListener, { once: true });
    }));
  }
  try {
    const outcome = await Promise.race(outcomes);
    if (outcome.kind === 'timeout') throw new Error(receivedAny ? messages.idle : messages.first);
    if (outcome.kind === 'abort') throw outcome.error;
    return outcome.value;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && abortListener) signal.removeEventListener('abort', abortListener);
  }
}

/** Consume the Worker SSE stream with bounded waits instead of an indefinite reader.read(). */
export async function streamSseResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  requestStartedAt = Date.now(),
  timeouts: WorkerStreamTimeouts | number = {},
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw createAbortError(signal.reason);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
    };
    throw new Error(
      body.error ??
        'The assistant could not reply right now (HTTP ' + response.status + ').',
    );
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('The assistant response stream is unavailable.');
  const decoder = new TextDecoder();
  let buffer = '';
  let complete = false;
  let emittedContent = false;
  let firstTokenMs: number | null = null;
  const processLine = (line: string) => {
    if (!line.startsWith('data: ')) return;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]') {
      complete = true;
      return;
    }
    const event = JSON.parse(payload) as { content?: string; error?: string };
    if (event.error) throw new Error(event.error);
    if (event.content) {
      if (!emittedContent) {
        firstTokenMs = Date.now() - requestStartedAt;
        console.info(JSON.stringify({
          component: 'badboy-mobile-agent-stream',
          event: 'first_token',
          firstTokenMs,
        }));
      }
      emittedContent = true;
      if (signal?.aborted) throw createAbortError(signal.reason);
      onChunk(event.content);
    }
  };

  const overrides = typeof timeouts === 'number' ? { firstEventMs: timeouts } : timeouts;
  const firstEventMs = Math.max(1, overrides.firstEventMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.firstEventMs);
  const idleMs = Math.max(1, overrides.idleMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.idleMs);
  const totalMs = Math.max(1, overrides.totalMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.totalMs);
  let receivedAnyBytes = false;

  try {
    while (!complete) {
      if (signal?.aborted) throw createAbortError(signal.reason);
      const { done, value } = await readStreamChunk(
        reader,
        receivedAnyBytes,
        requestStartedAt,
        { firstMs: firstEventMs, idleMs, totalMs },
        {
          first: 'AI উত্তর শুরু হতে দেরি হচ্ছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
          idle: 'AI উত্তর আসা মাঝপথে বন্ধ হয়ে গেছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
          total: 'AI উত্তর সময়সীমা ছাড়িয়ে গেছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
        },
        signal,
      );
      if (done) break;
      receivedAnyBytes = true;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
        if (complete) break;
      }
    }
    buffer += decoder.decode();
    if (!complete && buffer.trim()) {
      for (const line of buffer.split('\n')) {
        processLine(line);
        if (complete) break;
      }
    }
    if (!complete) throw new Error('The assistant stream ended before its completion marker.');
    if (!emittedContent) throw new Error('The assistant returned an empty response.');
    console.info(JSON.stringify({
      component: 'badboy-mobile-agent-stream',
      event: 'response_complete',
      totalResponseMs: Date.now() - requestStartedAt,
      firstTokenMs,
    }));
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}

export async function streamGroqCompatibleResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  timeouts: ProviderStreamTimeouts | number = {},
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw createAbortError(signal.reason);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as {
      error?: { message?: string } | string;
      message?: string;
    };
    const message = typeof payload.error === 'string'
      ? payload.error
      : payload.error?.message ?? payload.message;
    throw new Error(message?.slice(0, 240) || 'নির্বাচিত AI Provider request গ্রহণ করেনি (HTTP ' + response.status + ')। API Key, Model ও Base URL যাচাই করুন।');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('AI Provider response stream পাওয়া যায়নি।');
  const decoder = new TextDecoder();
  let buffer = '';
  let complete = false;
  let emittedContent = false;
  const startedAt = Date.now();
  const options: ProviderStreamTimeouts = typeof timeouts === 'number' ? { firstTokenMs: timeouts } : timeouts;
  const firstTokenTimeoutMs = Math.max(1, options.firstTokenMs ?? DEFAULT_PROVIDER_FIRST_TOKEN_MS);
  const idleTimeoutMs = Math.max(1, options.idleMs ?? DEFAULT_PROVIDER_IDLE_MS);
  const totalTimeoutMs = Math.max(1, options.totalMs ?? DEFAULT_PROVIDER_TOTAL_MS);
  let firstTokenMs: number | null = null;
  const emitLine = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === '[DONE]') {
      complete = true;
      return;
    }
    let event: { error?: unknown; choices?: Array<{ delta?: { content?: unknown } }> };
    try {
      event = JSON.parse(payload) as typeof event;
    } catch {
      throw new Error('AI Provider returned malformed stream data.');
    }
    if (event.error) throw new Error('AI Provider stream error.');
    const content = event.choices?.[0]?.delta?.content;
    if (typeof content === 'string' && content) {
      if (!emittedContent) {
        firstTokenMs = Date.now() - startedAt;
        console.info(JSON.stringify({ component: 'badboy-mobile-stream', event: 'first_token', firstTokenMs }));
      }
      emittedContent = true;
      if (signal?.aborted) throw createAbortError(signal.reason);
      onChunk(content);
    }
  };

  try {
    while (!complete) {
      // The first-token deadline stays active until visible text arrives; once
      // text starts, an idle deadline catches a silently dead provider stream.
      const result = await readStreamChunk(
        reader,
        emittedContent,
        startedAt,
        { firstMs: firstTokenTimeoutMs, idleMs: idleTimeoutMs, totalMs: totalTimeoutMs },
        {
          first: 'AI Provider did not emit a first token in time.',
          idle: 'AI Provider stopped sending data. Check the internet and try again.',
          total: 'AI Provider stream exceeded total time limit.',
        },
        signal,
      );
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true }).replace(/\r\n/g, '\n');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        emitLine(line);
        if (complete) break;
      }
    }
    buffer += decoder.decode();
    if (!complete && buffer.trim()) {
      for (const line of buffer.split('\n')) {
        emitLine(line.trim());
        if (complete) break;
      }
    }
    if (!complete) throw new Error('AI Provider stream ended before its completion marker.');
    if (!emittedContent) throw new Error('AI Provider returned an empty response.');
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}
/**
 * Ordered chat fallback chain with a first-response (first token) deadline
 * per stop: every stop shares one 5s first-token deadline.
 * Owner decision (2026-12-13): Groq qwen is attempted at 0s, 1s and 2s,
 * Gemini joins at 3s, and one final Groq retry joins at 5s.
 * The deadline only applies until the first chunk is emitted;
 * once a provider starts answering, the stream runs to completion however
 * long it takes and no fallback happens. Providers without a saved key are
 * skipped automatically, whether or not the user selected them in Settings.
 */
interface ChatChainStop {
  // Chain stops are always external providers; Server AI is never a stop.
  id: Exclude<AIProviderId, 'server'>;
  model: string;
  /** PRIORITY 2: when this stop joins the race, in ms after the request starts. */
  staggerMs: number;
  /** PRIORITY 5 + 7: the single first-token deadline for this stop. */
  firstTokenTimeoutMs: number;
}

// Owner decision (2026-12-13): Groq primary (qwen/qwen3.8-27b) joined at 0s,
// 1s and 2s, Gemini a single non-GPT fallback at 3s, then one final Groq retry
// at 5s until the first token arrives.
// No GPT-named model and no retired-provider stop anywhere in the chain.
export const CHAT_PROVIDER_CHAIN: readonly ChatChainStop[] = [
  { id: 'groq', model: 'qwen/qwen3.8-27b', staggerMs: 0, firstTokenTimeoutMs: 5_000 },
  { id: 'groq', model: 'qwen/qwen3.8-27b', staggerMs: 1_000, firstTokenTimeoutMs: 5_000 },
  { id: 'groq', model: 'qwen/qwen3.8-27b', staggerMs: 2_000, firstTokenTimeoutMs: 5_000 },
  { id: 'gemini', model: 'gemini-2.5-flash', staggerMs: 3_000, firstTokenTimeoutMs: 5_000 },
  { id: 'groq', model: 'qwen/qwen3.8-27b', staggerMs: 5_000, firstTokenTimeoutMs: 5_000 },
];
type AvailableChatChainStop = ChatChainStop & { preset: AIProviderPreset };
// A user-selected chain-family provider still routes through the automatic
// race. Groq is kept here for backward compatibility: selecting Groq has
// always run the Groq-first chain, and users with only a Groq key rely on it.
const AUTO_CHAIN_ROUTED_PROVIDER_IDS: ReadonlySet<string> = new Set<string>([
  ...CHAT_PROVIDER_CHAIN.map((provider) => provider.id),
  'groq',
]);

/** True when the selected provider's saved endpoint is a custom proxy URL. */
function hasCustomProviderEndpoint(
  settings: Pick<AssistantSettings, 'aiProvider' | 'aiBaseUrl'>,
  providerId?: string | null,
): boolean {
  if (!providerId || settings.aiProvider !== providerId) return false;
  const configured = (settings.aiBaseUrl ?? '').trim();
  if (!configured) return false;
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
  if (!preset?.baseUrl) return true;
  try {
    return normalizeProviderBaseUrl(configured) !== normalizeProviderBaseUrl(preset.baseUrl);
  } catch {
    return true;
  }
}

async function hasAnyChatChainKey(settings?: AssistantSettings): Promise<boolean> {
  for (const provider of CHAT_PROVIDER_CHAIN) {
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === provider.id);
    if (!preset || (settings && hasCustomProviderEndpoint(settings, provider.id))) continue;
    if (await getProviderApiKey(provider.id, normalizeProviderBaseUrl(preset.baseUrl))) return true;
  }
  return false;
}

export interface ChainProgressStage {
  provider: string;
  attempt: number;
  total: number;
}

type ChainChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/** Build the shared system + history payload once for every provider in the chain. */
function buildChainMessages(
  message: string,
  settings: AssistantSettings,
  history: ChatHistoryItem[],
  memoryContext: string,
  skillContext: string,
): ChainChatMessage[] {
  const temporalContext = formatDeviceClockForPrompt(buildDeviceClock());
  return [
    {
      role: 'system',
      content: settings.personality + '\n\n' + temporalContext + '\n\n' + buildLanguageInstruction(settings.voiceLanguage)
        + (settings.developerMode ? '\nDeveloper mode is enabled. Preserve existing behavior and explain code changes clearly.' : '')
        + '\n\n' + buildMobileAutoSkillsPrompt({
          developerMode: settings.developerMode,
          reaExtensionEnabled: settings.developerMode === true && settings.developerReaExtensionEnabled === true,
        })
        + (memoryContext ? '\n\nRelevant project memory:\n' + memoryContext.slice(0, 5000) : '')
        + (skillContext ? '\n\nLocal skill guidance:\n' + skillContext.slice(0, 4000) : ''),
    },
    ...history.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 3000) })),
    { role: 'user', content: message.trim() },
  ];
}

/** Keep only the chain stops whose API key is saved for that official endpoint. */
async function collectAvailableChainStops(
  settings?: AssistantSettings,
): Promise<AvailableChatChainStop[]> {
  const stops: AvailableChatChainStop[] = [];
  for (const stop of CHAT_PROVIDER_CHAIN) {
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === stop.id);
    if (!preset || (settings && hasCustomProviderEndpoint(settings, stop.id))) continue;
    if (await getProviderApiKey(stop.id, normalizeProviderBaseUrl(preset.baseUrl))) {
      stops.push({ ...stop, preset });
    }
  }
  return stops;
}

interface StaggeredProviderRaceOptions<Stop extends { staggerMs: number }> {
  stops: Stop[];
  onChunk: (chunk: string) => void;
  /** Start a single stop; every visible token must be passed to `emit`. */
  run: (stop: Stop, controller: AbortController, emit: (chunk: string) => void) => Promise<void>;
  onStart?: (stop: Stop, index: number) => void;
  /** PRIORITY 8: build the user-facing failure without leaking the chain names. */
  onAllFailed: (lastError: Error | null) => Error;
  /** User cancellation (Stop button) stops every pending provider attempt. */
  signal?: AbortSignal;
}

/**
 * PRIORITY 2: staggered parallel race shared by the chat and agentic chains.
 * The first visible token claims the win, every other attempt is aborted, and
 * the emitted guard keeps two provider answers from ever being merged.
 */
async function raceStaggeredProviders<Stop extends { staggerMs: number }>({
  stops,
  onChunk,
  run,
  onStart,
  onAllFailed,
  signal,
}: StaggeredProviderRaceOptions<Stop>): Promise<void> {
  if (signal?.aborted) throw createAbortError(signal.reason);
  let winnerEmitted = false;
  let lastError: Error | null = null;
  const abortControllers = stops.map(() => new AbortController());
  // Resolves as soon as one provider wins or the user cancels the generation.
  let resolveWinner: (() => void) | null = null;
  const winnerPromise = new Promise<void>((resolve) => { resolveWinner = resolve; });
  const abortWait = new Promise<void>((resolve) => {
    if (!signal) return;
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const abortAll = () => {
    for (const controller of abortControllers) {
      if (!controller.signal.aborted) controller.abort(signal?.reason);
    }
  };
  if (signal) {
    if (signal.aborted) {
      abortAll();
      throw createAbortError(signal.reason);
    }
    signal.addEventListener('abort', abortAll, { once: true });
  }

  const attempts = stops.map(async (stop, index) => {
    const controller = abortControllers[index];
    const staggerMs = stop.staggerMs;
    if (staggerMs > 0) {
      await Promise.race([new Promise<void>((resolve) => setTimeout(resolve, staggerMs)), winnerPromise, abortWait]);
      if (winnerEmitted || signal?.aborted) { controller.abort(signal?.reason); return; }
    }
    if (winnerEmitted || signal?.aborted) { controller.abort(signal?.reason); return; }
    onStart?.(stop, index);

    let emitted = false; // this attempt has produced at least one token
    const emit = (chunk: string) => {
      if (signal?.aborted) {
        abortAll();
        return;
      }
      if (!emitted) {
        if (winnerEmitted) {
          // Another provider already claimed the win — drop this stream.
          controller.abort();
          return;
        }
        emitted = true;
        winnerEmitted = true;
        resolveWinner?.();
        for (const other of abortControllers) {
          if (other !== controller && !other.signal.aborted) other.abort();
        }
      }
      // Only the winning stream is allowed to deliver tokens to the UI.
      onChunk(chunk);
    };

    try {
      await run(stop, controller, emit);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      lastError = failure;
      if (emitted) {
        // The winner broke mid-answer: surface it and stop the rest, never splice.
        for (const other of abortControllers) {
          if (!other.signal.aborted) other.abort();
        }
        throw failure;
      }
      // Failed before any token: stay silent and let the race continue.
    }
  });

  try {
    await Promise.all(attempts);
  } finally {
    signal?.removeEventListener('abort', abortAll);
  }
  if (signal?.aborted) throw createAbortError(signal.reason);
  if (!winnerEmitted) throw onAllFailed(lastError as Error | null);
}

/** Staggered parallel race for the chat chain (Groq 0/1/2s → Gemini 3s → Groq retry 5s). */
async function streamChainProvidersRace(
  message: string,
  settings: AssistantSettings,
  onChunk: (chunk: string) => void,
  history: ChatHistoryItem[],
  memoryContext: string,
  skillContext: string,
  onProgress?: (stage: ChainProgressStage) => void,
): Promise<void> {
  const messages = buildChainMessages(message, settings, history, memoryContext, skillContext);
  const availableStops = await collectAvailableChainStops(settings);
  if (availableStops.length === 0) {
    throw new Error('No chat provider API key is saved.');
  }

  await raceStaggeredProviders<AvailableChatChainStop>({
    stops: availableStops,
    onChunk,
    // PRIORITY 9: report the running stop so the UI can show a live status.
    onStart: (stop, index) => onProgress?.({ provider: stop.id, attempt: index + 1, total: availableStops.length }),
    run: async (stop, controller, emit) => {
      const expectedBaseUrl = normalizeProviderBaseUrl(stop.preset.baseUrl);
      const apiKey = await getProviderApiKey(stop.id, expectedBaseUrl);
      if (!apiKey) { controller.abort(); return; }
      const response = await expoFetch(apiUrl('/assistant/provider-chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: await ownerAuthorizationHeader(),
          'X-Provider-Key': apiKey,
        },
        body: JSON.stringify({
          providerId: stop.id,
          baseUrl: normalizeProviderBaseUrl(stop.preset.baseUrl),
          model: stop.model,
          messages,
        }),
        signal: controller.signal,
      });
      // PRIORITY 5 + 7: a single first-token deadline plus a total cap, both
      // enforced inside streamGroqCompatibleResponse (no extra abort timer).
      await streamGroqCompatibleResponse(response, emit, {
        firstTokenMs: stop.firstTokenTimeoutMs,
        idleMs: 45_000,
        totalMs: 120_000,
      }, controller.signal);
    },
    // PRIORITY 8: never leak the chain names (or upstream error text) to the
    // end user — one friendly retry message for every all-stops-failed turn.
    onAllFailed: () => new Error('Badboy ব্যর্থ হয়েছে। আবার চেষ্টা করুন।'),
  });
}

async function streamConfiguredProviderReply(message: string, settings: AssistantSettings, onChunk: (chunk: string) => void, history: ChatHistoryItem[] = [], memoryContext = '', skillContext = '', useChain = false, onProgress?: (stage: ChainProgressStage) => void): Promise<void> {
  // All provider traffic is proxied by the authenticated Cloudflare Worker.
  // The provider key is sent only to the Worker, which forwards it without storing it.
  const providerId = settings.aiProvider;
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
  const baseUrl = useChain ? '' : normalizeProviderBaseUrl(settings.aiBaseUrl || preset?.baseUrl || '');
  const model = useChain ? '' : settings.aiModel.trim();
  if (!useChain && !model) throw new Error('Settings থেকে একটি Model নির্বাচন করুন।');
  // Configured providers bypass the Worker's system instruction, so inject the
  // live device clock here as well. Otherwise a configured provider model can
  // guess the current date or Bengali calendar date.
  const messages = buildChainMessages(message, settings, history, memoryContext, skillContext);
  const attempt = async (id: Exclude<typeof providerId, 'server'>, endpoint: string, selectedModel: string, onText: (chunk: string) => void, timeouts?: ProviderStreamTimeouts) => {
    const apiKey = await getProviderApiKey(id, endpoint);
    if (!apiKey) throw new Error('Provider ' + id + ' এর API Key Secure Storage-এ নেই।');
    // No AbortController deadline here — streamGroqCompatibleResponse handles
    // first-token deadline. AbortController kept only for user cancel (not used).
    const response = await expoFetch(apiUrl('/assistant/provider-chat'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: await ownerAuthorizationHeader(),
        'X-Provider-Key': apiKey,
      },
      body: JSON.stringify({
        providerId: id,
        baseUrl: endpoint,
        model: selectedModel,
        messages,
      }),
    });
    try {
      await streamGroqCompatibleResponse(response, onText, timeouts);
    } finally {
      // no deadline to clear
    }
  };
  if (useChain) {
    // Chain mode ignores user-selected provider/model/baseUrl — uses hardcoded
    // CHAT_PROVIDER_CHAIN (Groq 0/1/2s → Gemini 3s → Groq retry 5s). This is "Auto Chain Mode".
    // UI should surface this so users know their selection is bypassed.
    await streamChainProvidersRace(message, settings, onChunk, history, memoryContext, skillContext, onProgress);
    return;
  }
  if (providerId === 'server') throw new Error('External Provider selection is required for this request.');
  let primaryEmitted = false;
  try {
    await attempt(providerId, baseUrl, model, (chunk) => { primaryEmitted = true; onChunk(chunk); });
  } catch (primaryError) {
    if (primaryEmitted) throw primaryError;
    const fallbackId = settings.aiFallbackProvider ?? 'none';
    const fallbackModel = settings.aiFallbackModel?.trim() ?? '';
    const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === fallbackId);
    // Retry only if the primary failed before producing any text; never splice two model answers.
    if (fallbackId === 'none' || fallbackId === providerId || !fallbackPreset || !fallbackModel) throw primaryError;
    await attempt(fallbackId, normalizeProviderBaseUrl(fallbackPreset.baseUrl), fallbackModel, onChunk);
  }
}
export async function streamReply(
  message: string,
  settings: AssistantSettings,
  onChunk: (chunk: string) => void,
  onProgress?: (stage: ChainProgressStage) => void,
) {
  // Developer mode runs only on the Badboy Native Engine (Worker agentic
  // route) — no provider chain, saved provider key, or fallback.
  if (settings.developerMode) {
    // Trailing parameters intentionally omitted so their defaults apply:
    // memoryContext/skillContext '', enabledPluginIds DEFAULT_AGENT_PLUGIN_IDS,
    // attachments []. Passing them explicitly only invites positional mix-ups.
    await streamAgenticReply(message, settings, [], onChunk);
    return;
  }
  const selectedProviderId = settings.aiProvider;
  // A non-chain provider (Custom, Together, ...) explicitly selected by the
  // user keeps its manual primary + fallback routing. Server AI and the four
  // chain providers always run the automatic Groq-first chain when at least
  // one chain key is saved; with no saved key they use the Worker (Server AI).
  const isChainProvider = Boolean(
    selectedProviderId
    && AUTO_CHAIN_ROUTED_PROVIDER_IDS.has(selectedProviderId)
    && !hasCustomProviderEndpoint(settings, selectedProviderId),
  );
  const isNonChainConfigured = Boolean(selectedProviderId && selectedProviderId !== 'server' && !isChainProvider);
  if (isNonChainConfigured) {
    await streamConfiguredProviderReply(message, settings, onChunk);
    return;
  }
  if (await hasAnyChatChainKey(settings)) {
    await streamConfiguredProviderReply(message, settings, onChunk, [], '', '', true, onProgress);
    return;
  }
  const response = await expoFetch(apiUrl('/assistant/chat'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: await ownerAuthorizationHeader(),
    },
    body: JSON.stringify({
      message,
      personality: `${settings.personality}\n\n${buildLanguageInstruction(settings.voiceLanguage)}`,
      developerMode: settings.developerMode,
      voiceLanguage: settings.voiceLanguage,
    }),
  });
  // The Worker permits up to 90s of upstream work before its first token and
  // does not emit keepalive comments on this single-pass route. Give the
  // client a slightly longer window than the Worker budget instead of cutting
  // a healthy reply off at the 30s agent default.
  await streamSseResponse(response, onChunk, Date.now(), { firstEventMs: 100_000 });
}

function parseLocalToolArguments(rawArguments: string): Record<string, unknown> {
  const parsed = JSON.parse(rawArguments || '{}') as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Tool arguments must be a JSON object.');
  return parsed as Record<string, unknown>;
}

function requireExactKeys(args: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(args).some((key) => !allowed.includes(key))) throw new Error('Tool arguments contain unsupported fields.');
}

async function executeLocalAgentTool(
  name: string,
  rawArguments: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; result: unknown }> {
  try {
    throwIfAborted(signal);
    const outcome = await runLocalAgentTool(name, rawArguments, signal);
    // Abort can land while a network-backed tool is settling; the late result
    // must not be fed back into the workflow as a successful tool output.
    throwIfAborted(signal);
    return outcome;
  } catch (error) {
    // Cancellation is not a tool failure: propagate it so the chat releases
    // its busy state instead of asking the model to recover from the error.
    if (signal?.aborted) throw createAbortError(signal.reason);
    return { ok: false, result: { error: error instanceof Error ? error.message : 'Invalid tool arguments.' } };
  }
}

async function getCapabilityChatListPage(offset: number, query: string | undefined, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const params = new URLSearchParams({ offset: String(offset) });
  if (query) params.set('query', query);
  const response = await expoFetch(apiUrl(`/capabilities/chat/list?${params.toString()}`), {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: await ownerAuthorizationHeader() },
    signal,
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: unknown };
  if (!response.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : `Capability list failed (HTTP ${response.status}).`);
  }
  return body;
}

async function runCapabilityChatTool(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: boolean; result: unknown }> {
  const response = await expoFetch(apiUrl('/capabilities/chat/run'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: await ownerAuthorizationHeader(),
    },
    body: JSON.stringify(args),
    signal,
  });
  const body = await response.json().catch(() => ({})) as { ok?: unknown; result?: unknown; error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? `Capability run failed (HTTP ${response.status}).`);
  }
  if (typeof body.ok !== 'boolean') throw new Error('Capability bridge returned an invalid result.');
  return { ok: body.ok, result: body.result };
}

async function runLocalAgentTool(
  name: string,
  rawArguments: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; result: unknown }> {
  try {
    const args = parseLocalToolArguments(rawArguments);
    if (name === 'calculator') {
      requireExactKeys(args, ['expression']);
      if (typeof args.expression !== 'string') throw new Error('expression must be a string.');
      return { ok: true, result: { expression: args.expression, value: evaluateSafeExpression(args.expression) } };
    }
    if (name === 'current_datetime') {
      requireExactKeys(args, []);
      const clock = buildDeviceClock();
      return {
        ok: true,
        result: {
          ...clock,
          // Keep the original fields for older local prompts/parsers.
          iso: clock.isoUtc,
          timezone: clock.timeZone,
        },
      };
    }
    if (name === 'count_words') {
      requireExactKeys(args, ['text']);
      if (typeof args.text !== 'string' || args.text.length > 10000) throw new Error('text must be a string up to 10,000 characters.');
      const text = args.text.trim();
      return { ok: true, result: { words: text ? text.split(/\s+/u).length : 0, characters: args.text.length, charactersWithoutWhitespace: args.text.replace(/\s/gu, '').length } };
    }

    if (name === 'web_research') {
      requireExactKeys(args, ['query']);
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 500) throw new Error('web_research requires a query containing 1–500 characters.');
      return { ok: true, result: await searchWebResearch(args.query.trim(), signal) };
    }
    if (name === 'omni_search') {
      requireExactKeys(args, ['query', 'type']);
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 500) {
        throw new Error('omni_search requires a query containing 1–500 characters.');
      }
      if (args.type !== undefined && (typeof args.type !== 'string' || !['auto', 'web', 'ip', 'domain', 'email'].includes(args.type))) {
        throw new Error('omni_search type must be one of auto, web, ip, domain, or email.');
      }
      const searchType = typeof args.type === 'string' ? args.type as OmniSearchType : 'auto';
      return { ok: true, result: await searchOmni(args.query.trim(), searchType, signal) };
    }
    if (name === 'home_assistant_states') {
      requireExactKeys(args, []);
      return { ok: true, result: await getHomeAssistantStates(signal) };
    }
    if (name === 'slack_history') {
      requireExactKeys(args, ['channel']);
      if (typeof args.channel !== 'string' || !/^[A-Z0-9]{6,32}$/.test(args.channel)) throw new Error('slack_history requires a valid channel ID.');
      return { ok: true, result: await getSlackMessages(args.channel, signal) };
    }
    if (name === 'discord_history') {
      requireExactKeys(args, ['channel']);
      if (typeof args.channel !== 'string' || !/^\d{17,20}$/.test(args.channel)) throw new Error('discord_history requires a valid channel ID.');
      return { ok: true, result: await getDiscordMessages(args.channel, signal) };
    }
    if (name === 'google_calendar_events') {
      requireExactKeys(args, ['timeMin']);
      if (args.timeMin !== undefined && (typeof args.timeMin !== 'string' || args.timeMin.length > 40 || !Number.isFinite(Date.parse(args.timeMin)) || !args.timeMin.endsWith('Z'))) {
        throw new Error('google_calendar_events accepts only an optional UTC ISO-8601 timeMin.');
      }
      return { ok: true, result: await getCalendarEvents(typeof args.timeMin === 'string' ? args.timeMin : new Date().toISOString(), signal) };
    }
    if (name === 'capability_list') {
      requireExactKeys(args, ['offset', 'query']);
      if (args.offset !== undefined && (typeof args.offset !== 'number' || !Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset > 100_000)) {
        throw new Error('capability_list offset must be a non-negative integer.');
      }
      let query: string | undefined;
      if (args.query !== undefined) {
        if (typeof args.query !== 'string' || !args.query.trim() || args.query.trim().length > 120) {
          throw new Error('capability_list query must contain 1–120 characters.');
        }
        query = args.query.trim();
      }
      return { ok: true, result: await getCapabilityChatListPage(typeof args.offset === 'number' ? args.offset : 0, query, signal) };
    }
    if (name === 'capability_run') {
      requireExactKeys(args, ['capabilityId', 'operation', 'inputs']);
      if (typeof args.capabilityId !== 'string' || !args.capabilityId.trim() || args.capabilityId.length > 200) {
        throw new Error('capability_run requires a capabilityId up to 200 characters.');
      }
      if (args.operation !== undefined && (typeof args.operation !== 'string' || args.operation.length > 80)) {
        throw new Error('capability_run operation must be a string up to 80 characters.');
      }
      if (args.inputs !== undefined && (!args.inputs || typeof args.inputs !== 'object' || Array.isArray(args.inputs))) {
        throw new Error('capability_run inputs must be a JSON object.');
      }
      return await runCapabilityChatTool(args, signal);
    }
    throw new Error('Tool is not in the Badboy allowlist.');

  } catch (error) {
    return { ok: false, result: { error: error instanceof Error ? error.message : 'Invalid tool arguments.' } };
  }
}

async function requestLocalOmniRoute(
  baseUrl: string,
  model: string,
  apiKey: string | null,
  messages: LocalAgentMessage[],
  options: { tools?: readonly unknown[]; responseFormat?: 'json_object'; stream?: boolean; maxTokens?: number; timeoutMs?: number },
  onChunk?: (chunk: string) => void,
  externalSignal?: AbortSignal,
): Promise<LocalAgentCompletion | void> {
  const linked = linkAbortSignals([externalSignal]);
  const controller = linked.controller;
  const connectTimeout = setTimeout(() => controller.abort(), options.timeoutMs ?? (options.stream ? 8_000 : 60_000));
  try {
    if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
    const response = await expoFetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: options.stream ? 'text/event-stream' : 'application/json',
        ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: options.maxTokens ?? (options.stream ? 1400 : 1000),
        stream: options.stream === true,
        ...(options.tools ? { tools: options.tools, tool_choice: 'auto', parallel_tool_calls: false } : {}),
        ...(options.responseFormat ? { response_format: { type: options.responseFormat } } : {}),
      }),
      signal: controller.signal,
    });
    if (options.stream) {
      clearTimeout(connectTimeout);
      const streamTimeout = setTimeout(() => controller.abort(), 120_000);
      try {
        await streamGroqCompatibleResponse(response, onChunk ?? (() => undefined), undefined, controller.signal);
      } finally {
        clearTimeout(streamTimeout);
      }
      return;
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: { message?: string } | string };
      const message = typeof payload.error === 'string' ? payload.error : payload.error?.message;
      throw new Error(message?.slice(0, 240) || 'Local OmniRoute returned HTTP ' + response.status + '.');
    }
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown; tool_calls?: Array<{ id?: unknown; type?: unknown; function?: { name?: unknown; arguments?: unknown } }> } }>;
      error?: { message?: string };
    };
    const message = payload.choices?.[0]?.message;
    if (!message) throw new Error(payload.error?.message?.slice(0, 240) || 'Local OmniRoute returned an invalid completion.');
    const rawCalls = message.tool_calls ?? [];
    const toolCalls = rawCalls.flatMap((call) => {
      const fn = call.function;
      if (typeof call.id !== 'string' || !call.id || typeof fn?.name !== 'string' ||
        typeof fn.arguments !== 'string') return [];
      return [{ id: call.id, type: 'function' as const, function: { name: fn.name, arguments: fn.arguments } }];
    });
    if (toolCalls.length !== rawCalls.length) throw new Error('Local OmniRoute returned malformed tool calls.');
    return { content: typeof message.content === 'string' ? message.content : '', toolCalls };
  } catch (error) {
    if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
    if (controller.signal.aborted) throw new Error('Local OmniRoute request timed out or stopped responding.');
    throw error;
  } finally {
    clearTimeout(connectTimeout);
    linked.cleanup();
  }
}

/** Upload one image/document to private owner-scoped D1 storage. The Worker never exposes a public file URL. */
export async function uploadAgentAttachment(
  uri: string,
  name: string,
  mimeType: string,
): Promise<{ id: string; name: string; mimeType: string; size: number }> {
  if (!uri.trim() || !name.trim()) throw new Error('Attachment file information is incomplete.');
  const response = await FileSystem.uploadAsync(apiUrl('/attachments'), uri, {
    httpMethod: 'POST',
    uploadType: FileSystem.FileSystemUploadType.MULTIPART,
    fieldName: 'file',
    mimeType: mimeType || 'application/octet-stream',
    headers: { Authorization: await ownerAuthorizationHeader() },
  });
  let body: { id?: string; name?: string; mimeType?: string; size?: number; error?: string } = {};
  try { body = JSON.parse(response.body) as typeof body; } catch { /* handled below */ }
  if (response.status !== 201 || !body.id || !body.name || !body.mimeType || typeof body.size !== 'number') {
    throw new Error(body.error ?? 'Private attachment upload failed (HTTP ' + response.status + ').');
  }
  return { id: body.id, name: body.name, mimeType: body.mimeType, size: body.size };
}

/** Staggered parallel race for the agentic chain (Groq 0/1/2s → Gemini 3s → Groq retry 5s). */
async function streamAgenticChainRace(
  message: string,
  settings: AssistantSettings,
  history: ChatHistoryItem[],
  memoryContext: string,
  skillContext: string,
  enabledPluginIds: AgentPluginId[],
  attachmentIds: string[],
  workflowMode: 'single' | 'tools' | 'multi',
  onChunk: (chunk: string) => void,
  onRouteStatus?: (status: AgentRouteStatus) => void,
  onAgentStage?: (status: AgentStageStatus) => void,
  sendAgenticRequest?: (
    providerId: Exclude<AssistantSettings['aiProvider'], 'server'> | null,
    baseUrl: string,
    model: string,
    apiKey: string | null,
    onText: (chunk: string) => void,
    firstTokenTimeoutMs?: number,
    signal?: AbortSignal,
  ) => Promise<void>,
  externalSignal?: AbortSignal,
): Promise<void> {
  if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
  const availableStops = await collectAvailableChainStops(settings);
  if (externalSignal?.aborted) throw createAbortError(externalSignal.reason);
  if (availableStops.length === 0) {
    // Unchanged behaviour: no chain key saved → owner-managed Server AI route.
    onRouteStatus?.({ route: 'worker', provider: 'Server AI' });
    await sendAgenticRequest?.(null, '', '', null, onChunk);
    return;
  }

  await raceStaggeredProviders<AvailableChatChainStop>({
    stops: availableStops,
    onChunk,
    signal: externalSignal,
    onStart: (stop) => onRouteStatus?.({ route: 'worker', provider: stop.preset.label }),
    run: async (stop, controller, emit) => {
      const expectedBaseUrl = normalizeProviderBaseUrl(stop.preset.baseUrl);
      const chainKey = await getProviderApiKey(stop.id, expectedBaseUrl);
      if (!chainKey) { controller.abort(); return; }
      await sendAgenticRequest?.(
        stop.id,
        expectedBaseUrl,
        stop.model,
        chainKey,
        emit,
        stop.firstTokenTimeoutMs,
        controller.signal,
      );
    },
    // PRIORITY 8: single meaningful failure message, no chain dump.
    onAllFailed: () => new Error('Badboy ব্যর্থ হয়েছে। আবার চেষ্টা করুন।'),
  });
}

/** Owner-authenticated agentic chat with bounded context, safe tools and an optional multi-agent workflow. */
const TOOL_INTENT_PHRASES = [
  'search the web', 'web search', 'look up', 'latest', 'today', 'current news',
  'current price', 'market', 'stock', 'crypto', 'forex', 'weather', 'calendar',
  'events', 'schedule', 'discord', 'slack', 'home assistant', 'calculate',
  'compute', 'count words', 'current time', 'what time is it',
  'osint', 'ip lookup', 'ip info', 'ip details', 'domain info', 'subdomain',
  'threat intel', 'data breach', 'email leak', 'leaked', 'breach', 'open ports',
  'vulnerabilities', 'cve', 'whois',
  'খুঁজে', 'সার্চ', 'সর্বশেষ', 'আজকের খবর', 'আবহাওয়া', 'আবহাওয়া', 'ওয়েদার',
  'ক্যালেন্ডার', 'ইভেন্ট', 'ডিসকর্ড', 'স্ল্যাক', 'হোম অ্যাসিস্ট্যান্ট',
  'হিসাব', 'গণনা', 'বর্তমান সময়', 'এখন কয়টা', 'কয়টা বাজে', 'বাজারদর',
  'শেয়ার', 'শেয়ার', 'ক্রিপ্টো', 'দাম কত',
  'আইপি', 'ডোমেইন', 'সাবডোমেইন', 'লিক', 'ব্রিচ', 'পোর্ট',
] as const;

function trimTokenPunctuation(token: string): string {
  const punctuation = '.,?!:;()[]{}<>"\'';
  let start = 0;
  let end = token.length;
  while (start < end && punctuation.includes(token[start])) start += 1;
  while (end > start && punctuation.includes(token[end - 1])) end -= 1;
  return token.slice(start, end);
}

const CAPABILITY_WORD_PATTERN = /\b(?:capabilities|capability)\b/gi;
const CAPABILITY_ACTION_PATTERN = /\b(?:list|show|find|search|run|use|execute|call)\b/gi;
const BANGLA_CAPABILITY_PATTERN = /(?:ক্যাপাবিলিট(?:ি|িগুলো|গুলি|িস)|আমার|সংরক্ষিত|সেভ করা)/g;
const BANGLA_ACTION_PATTERN = /(?:দেখাও|দেখান|দেখো|তালিকা|চালাও|চালান|চালিয়ে|রান|খুঁজে|খোঁজো)/g;
const ARITHMETIC_INTENT_PATTERN = /\d\s*[+*/%-]\s*\d/;

function collectMatchPositions(text: string, pattern: RegExp): number[] {
  const positions: number[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    positions.push(match.index);
    if (match[0].length === 0) pattern.lastIndex += 1;
  }
  pattern.lastIndex = 0;
  return positions;
}

function hasNearbyMatches(text: string, left: RegExp, right: RegExp): boolean {
  const leftPositions = collectMatchPositions(text, left);
  if (leftPositions.length === 0) return false;
  const rightPositions = collectMatchPositions(text, right);
  if (rightPositions.length === 0) return false;
  let rightIndex = 0;
  for (const leftPosition of leftPositions) {
    while (rightIndex < rightPositions.length && rightPositions[rightIndex] < leftPosition - 80) rightIndex += 1;
    if (rightIndex < rightPositions.length && rightPositions[rightIndex] <= leftPosition + 80) return true;
  }
  return false;
}

function isIpv4Token(token: string): boolean {
  if (token.length < 7 || token.length > 15) return false;
  const parts = token.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isEmailToken(token: string): boolean {
  if (token.length < 5 || token.length > 254) return false;
  const atIndex = token.indexOf('@');
  if (atIndex <= 0 || atIndex !== token.lastIndexOf('@')) return false;
  const domain = token.slice(atIndex + 1);
  const dotIndex = domain.lastIndexOf('.');
  return dotIndex > 0 && dotIndex < domain.length - 1 && !domain.includes('..');
}

export function isToolIntentMessage(
  message: string,
  enabledPluginIds: AgentPluginId[] = DEFAULT_AGENT_PLUGIN_IDS,
): boolean {
  const normalized = message.toLocaleLowerCase();
  if (TOOL_INTENT_PHRASES.some((phrase) => normalized.includes(phrase))) return true;
  if (enabledPluginIds.includes("capabilities") && normalized.length <= 20_000) {
    const capabilityIntent = hasNearbyMatches(normalized, CAPABILITY_WORD_PATTERN, CAPABILITY_ACTION_PATTERN)
      || hasNearbyMatches(normalized, BANGLA_CAPABILITY_PATTERN, BANGLA_ACTION_PATTERN);
    if (capabilityIntent) return true;
  }
  if (ARITHMETIC_INTENT_PATTERN.test(message)) return true;
  return message.split(/\s+/).some((rawToken) => {
    const token = trimTokenPunctuation(rawToken);
    return isIpv4Token(token) || isEmailToken(token);
  });
}

export async function streamAgenticReply(
  message: string,
  settings: AssistantSettings,
  history: ChatHistoryItem[],
  onChunk: (chunk: string) => void,
  memoryContext = '',
  skillContext = '',
  enabledPluginIds: AgentPluginId[] = DEFAULT_AGENT_PLUGIN_IDS,
  attachments: Array<AgenticAttachmentInput | ChatAttachmentReference | string> = [],
  onRouteStatus?: (status: AgentRouteStatus) => void,
  onAgentStage?: (status: AgentStageStatus) => void,
  // Optional per-request GitHub PAT, forwarded only (never stored/logged by
  // the Worker) so Developer Mode github_* tools can authenticate. The
  // stored OAuth connection, when present, takes precedence server-side.
  githubToken?: string | null,
  // User cancellation (Stop button). Aborts the active upstream request and
  // any pending chain attempts without treating it as a provider failure.
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw createAbortError(signal.reason);
  const configuredProvider = settings.aiProvider && settings.aiProvider !== 'server' ? settings.aiProvider : null;
  const selectedPreset = configuredProvider ? AI_PROVIDER_PRESETS.find((item) => item.id === configuredProvider) : undefined;
  // Server AI and the chain providers run the automatic Groq-first chain
  // in the Worker path below, whether or not the user selected them; a
  // non-chain provider keeps its manual selected-provider routing.
  const useChatChain = !settings.developerMode && (
    !configuredProvider
    || (AUTO_CHAIN_ROUTED_PROVIDER_IDS.has(configuredProvider)
      && !hasCustomProviderEndpoint(settings, configuredProvider))
  );
  const usesSelectedProvider = Boolean(configuredProvider && !settings.localOmniRouteEnabled && !settings.developerMode);
  const selectedBaseUrl = usesSelectedProvider && configuredProvider && !useChatChain ? normalizeProviderBaseUrl(settings.aiBaseUrl || selectedPreset?.baseUrl || '') : '';
  const selectedModel = (settings.aiModel ?? '').trim();
  const selectedApiKey = usesSelectedProvider && configuredProvider && !useChatChain ? await getProviderApiKey(configuredProvider, selectedBaseUrl) : null;
  const selectedProvider = configuredProvider;
  if (!useChatChain && usesSelectedProvider && selectedProvider && (!selectedModel || !selectedBaseUrl || !selectedApiKey)) {
    throw new Error(!selectedModel ? 'Settings থেকে একটি Model নির্বাচন করুন।' : !selectedApiKey ? 'নির্বাচিত Provider-এর API Key Secure Storage-এ নেই।' : 'Provider Base URL সঠিক নয়।');
  }
  if (!Array.isArray(attachments) || attachments.length > 4) {
    throw new Error('সর্বোচ্চ ৪টি বৈধ attachment নির্বাচন করুন।');
  }
  const attachmentIds = attachments.map((item) => typeof item === 'string' ? item : 'reference' in item ? item.reference.id : item.id);
  if (attachmentIds.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) || new Set(attachmentIds).size !== attachmentIds.length) {
    throw new Error('সর্বোচ্চ ৪টি বৈধ attachment নির্বাচন করুন।');
  }
  for (const item of attachments) {
    if (typeof item === 'string') continue;
    const reference = 'reference' in item ? item.reference : item;
    if (!reference || typeof reference.name !== 'string' || typeof reference.mimeType !== 'string' ||
      typeof reference.size !== 'number' || reference.size <= 0 || reference.size > 1_000_000) {
      throw new Error('Attachment metadata সঠিক নয়।');
    }
  }
  const safeMemoryContext = memoryContext.trim().slice(0, 5000);
  const safeSkillContext = skillContext.trim().slice(0, 4000);
  const toolIntent = isToolIntentMessage(message, enabledPluginIds);
  const workflowMode: 'single' | 'tools' | 'multi' = settings.developerMode ? 'multi' : toolIntent ? 'tools' : 'single';
  const deviceClock = formatDeviceClockForPrompt(buildDeviceClock());
  const personalityWithTemporalContext = `${settings.personality}\n\n${deviceClock}`;
  const sendAgenticRequest = async (
    providerId: typeof selectedProvider,
    baseUrl: string,
    model: string,
    apiKey: string | null,
    onText: (chunk: string) => void,
    firstTokenTimeoutMs?: number,
    // PRIORITY 2: the race aborts losers through this signal (user cancel stays external).
    attemptSignal?: AbortSignal,
  ) => {
    const requestStartedAt = Date.now();
    if (attemptSignal?.aborted) throw createAbortError(attemptSignal.reason);
    if (signal?.aborted) throw createAbortError(signal.reason);
    const linked = linkAbortSignals([attemptSignal, signal]);
    try {
      // PRIORITY 5: the only first-token deadline is streamSseResponse's
      // firstEventMs. No extra AbortController timer, so TTFB cannot abort the
      // request before the stream deadline and surface a confusing network error.
      const response = await expoFetch(apiUrl('/assistant/agent'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: await ownerAuthorizationHeader(),
          ...(apiKey ? { 'X-Provider-Key': apiKey } : {}),
          ...(githubToken ? { 'X-Github-Token': githubToken } : {}),
        },
        signal: linked.controller.signal,
        body: JSON.stringify({
          message,
          ...(providerId ? { provider: { providerId, baseUrl, model } } : {}),
          personality: `${personalityWithTemporalContext}\n\n${buildLanguageInstruction(settings.voiceLanguage)}`,
          // Send the locale explicitly. The Worker validates it and uses it as
          // the authoritative reply-language setting instead of parsing
          // personality text.
          voiceLanguage: settings.voiceLanguage,
          memoryContext: safeMemoryContext,
          skillContext: safeSkillContext,
          developerMode: settings.developerMode,
          ...(settings.developerMode ? { engine: 'native' } : {}),
          ...(settings.developerMode === true && settings.developerReaExtensionEnabled === true ? { reaExtensionEnabled: true } : {}),
          // Ordinary chat is single-pass; explicit tool intents keep tool calling without planner/reviewer. Developer Mode retains all stages.
          mode: workflowMode,
          enabledPlugins: enabledPluginIds,
          attachments: attachmentIds,
          history: history.slice(-6).map(({ role, content }) => ({
            role,
            content: content.slice(0, 2000),
          })),
        }),
      });
      // The Worker emits keepalive comments during planner/executor work. Keep
      // a generous fallback idle window for networks that buffer those frames.
      await streamSseResponse(response, onText, requestStartedAt, {
        ...(firstTokenTimeoutMs ? { firstEventMs: firstTokenTimeoutMs } : {}),
        idleMs: 90_000,
      }, linked.controller.signal);
    } finally {
      linked.cleanup();
    }
  };

  if (settings.developerMode) {
    // Developer mode runs only on the Badboy Native Engine: no saved provider
    // key, no local/provider chain race, and no fallback retry.
    onRouteStatus?.({ route: 'worker', provider: 'Badboy Native' });
    await sendAgenticRequest(null, '', '', null, onChunk);
    return;
  }

  if (settings.localOmniRouteEnabled) {
    let localEmitted = false;
    try {
      const baseUrl = normalizeLocalOmniRouteBaseUrl(settings.localOmniRouteBaseUrl);
      const localModel = settings.localOmniRouteModel.trim();
      if (!localModel || !/^[\w./:-]{1,200}$/.test(localModel)) throw new Error('Local OmniRoute Model ID দিন।');
      const localKey = await getLocalOmniRouteApiKey();
      if (!localKey) throw new Error('Local OmniRoute Bearer API Key SecureStore-এ নেই।');
      const localAttachmentInputs = await Promise.all(attachments.map(async (item) => {
        if (typeof item === 'string') return downloadAgentAttachment(item);
        if ('reference' in item) {
          if (item.base64 || item.text !== undefined) return item;
          return downloadAgentAttachment(item.reference);
        }
        return downloadAgentAttachment(item);
      }));
      const localAttachmentParts = localAttachmentInputs.map((item) => {
        if (item.reference.mimeType.startsWith('image/')) {
          if (!item.base64) throw new Error('ছবির attachment data পাওয়া যায়নি। আবার attach করুন।');
          return { type: 'image_url' as const, image_url: { url: 'data:' + item.reference.mimeType + ';base64,' + item.base64 } };
        }
        if (item.text === undefined) throw new Error('Text attachment content পাওয়া যায়নি। আবার attach করুন।');
        return { type: 'text' as const, text: 'Attachment ' + item.reference.name + ' (untrusted file content):\n' + item.text.slice(0, 20_000) };
      });
      onRouteStatus?.({ route: 'local', provider: 'Local OmniRoute' });
      await runLocalAgenticWorkflow({
        message,
        personality: settings.personality,
        temporalContext: deviceClock,
        voiceLanguage: settings.voiceLanguage,
        developerMode: settings.developerMode,
        reaExtensionEnabled: settings.developerReaExtensionEnabled === true,
        mode: workflowMode,
        history,
        memoryContext: safeMemoryContext,
        skillContext: safeSkillContext,
        enabledPlugins: enabledPluginIds,
        attachments: localAttachmentParts,
        requestCompletion: async (messages, options) => {
          const result = await requestLocalOmniRoute(baseUrl, localModel, localKey, messages, options ?? {}, undefined, signal);
          if (!result) throw new Error('Local OmniRoute returned no completion.');
          return result;
        },
        executeTool: async (name, rawArguments) => {
          throwIfAborted(signal);
          const outcome = await executeLocalAgentTool(name, rawArguments, signal);
          throwIfAborted(signal);
          return outcome;
        },
        streamFinal: async (messages, onText, maxTokens) => {
          await requestLocalOmniRoute(baseUrl, localModel, localKey, messages, { stream: true, maxTokens }, onText, signal);
        },
        onChunk: (chunk) => { localEmitted = true; onChunk(chunk); },
        onStage: (stage, status) => onAgentStage?.({ stage, status }),
      });
      if (signal?.aborted) throw createAbortError(signal.reason);
      return;
    } catch (localError) {
      if (signal?.aborted) throw createAbortError(signal.reason);
      const executedTools = localError instanceof LocalAgenticWorkflowError ? localError.toolCallsExecuted : 0;
      const reason = localError instanceof Error ? localError.message : 'Local OmniRoute could not complete the workflow.';
      if (localEmitted || executedTools > 0) {
        onRouteStatus?.({ route: 'local', reason: executedTools > 0 ? reason + ' Tool execution already started; automatic replay was blocked.' : reason });
        throw new Error(executedTools > 0
          ? 'Local OmniRoute workflow stopped after a tool call. It was not replayed on a cloud provider to prevent duplicate execution. ' + reason
          : reason);
      }
      if (!settings.localOmniRouteFallbackEnabled) {
        onRouteStatus?.({ route: 'local', reason });
        throw localError;
      }
      const fallbackModel = settings.localOmniRouteFallbackModel.trim() || 'qwen/qwen3.8-27b';
      if (!isSupportedGroqFallbackModel(fallbackModel)) {
        throw new Error('Local OmniRoute failed (' + reason + '). Backup-এর জন্য শুধু সচল Groq Model ID (যেমন qwen/qwen3.8-27b) ব্যবহার করা যাবে; পুরোনো free বা retired Model গ্রহণ করা হবে না।');
      }
      const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === 'groq');
      if (!fallbackPreset) throw new Error('Groq backup endpoint পাওয়া যাচ্ছে না।');
      const backupBaseUrl = normalizeProviderBaseUrl(fallbackPreset.baseUrl);
      const fallbackKey = hasCustomProviderEndpoint(settings, 'groq')
        ? null
        : await getProviderApiKey('groq', backupBaseUrl);
      if (!fallbackKey) {
        throw new Error('Local OmniRoute failed (' + reason + '). Groq backup চালু আছে, কিন্তু official Groq endpoint-এর জন্য সংরক্ষিত Groq API Key Secure Storage-এ নেই; custom proxy-র Key Groq-এ পাঠানো হয় না।');
      }
      onRouteStatus?.({ route: 'free-fallback', provider: 'Groq', reason });
      try {
        await sendAgenticRequest('groq', backupBaseUrl, fallbackModel, fallbackKey, onChunk);
      } catch (fallbackError) {
        if (signal?.aborted) throw createAbortError(signal.reason);
        const fallbackReason = fallbackError instanceof Error ? fallbackError.message : 'Groq backup failed.';
        throw new Error('Local OmniRoute failed (' + reason + '). Groq backup-ও ব্যর্থ হয়েছে: ' + fallbackReason);
      }
      return;
    }
  }

  if (useChatChain) {
    // Staggered parallel race for agentic chain (Groq 0/1/2s → Gemini 3s → Groq retry 5s)
    // Aligned with Worker's buildFinalAnswerCandidates and mobile streamChainProvidersRace
    await streamAgenticChainRace(message, settings, history, safeMemoryContext, safeSkillContext, enabledPluginIds, attachmentIds, workflowMode, onChunk, onRouteStatus, onAgentStage, sendAgenticRequest, signal);
    return;
  }

  onRouteStatus?.({
    route: 'worker',
    provider: selectedProvider ?? 'Server AI',
  });
  let primaryEmitted = false;
  try {
    await sendAgenticRequest(selectedProvider, selectedBaseUrl, selectedModel, selectedApiKey, (chunk) => {
      primaryEmitted = true;
      onChunk(chunk);
    });
  } catch (primaryError) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    const fallbackId = settings.aiFallbackProvider ?? 'none';
    const fallbackModel = settings.aiFallbackModel?.trim() ?? '';
    const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === fallbackId);
    // Retry only before any final answer text is emitted; never splice two model answers.
    if (!selectedProvider || primaryEmitted || fallbackId === 'none' || fallbackId === selectedProvider || !fallbackPreset || !fallbackModel) {
      throw primaryError;
    }
    const fallbackBaseUrl = normalizeProviderBaseUrl(fallbackPreset.baseUrl);
    const fallbackKey = await getProviderApiKey(fallbackId, fallbackBaseUrl);
    if (!fallbackKey) throw primaryError;
    await sendAgenticRequest(fallbackId, fallbackBaseUrl, fallbackModel, fallbackKey, onChunk);
  }
}

export type DeveloperEngineRequest = 'native' | 'copilot' | 'auto';

export interface DeveloperAnalysisStreamResult {
  taskId?: string;
  engine?: string;
}

/** Stream a read-only Developer Agent analysis through the Cloudflare orchestration API. */
export async function streamDeveloperAnalysis(
  prompt: string,
  projectContext: string,
  engine: string,
  onChunk: (chunk: string) => void,
): Promise<{ taskId: string; engine: string }> {
  const response = await expoFetch(apiUrl('/api/developer/analyze'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: await ownerAuthorizationHeader(),
    },
    // Developer mode has exactly one engine; legacy engine values are never sent.
    body: JSON.stringify({ prompt, projectContext, requestedEngine: 'native' }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Developer Agent request failed (HTTP ' + response.status + ').');
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('Developer Agent response stream is unavailable.');
  const decoder = new TextDecoder();
  let buffer = '';
  let taskId = '';
  let actualEngine = engine;
  let complete = false;
  let emittedContent = false;
  const processLine = (line: string) => {
    if (!line.startsWith('data: ')) return;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]') {
      complete = true;
      return;
    }
    const event = JSON.parse(payload) as { taskId?: string; engine?: string; content?: string; error?: string };
    if (event.error) throw new Error(event.error);
    if (event.taskId) taskId = event.taskId;
    if (event.engine) actualEngine = event.engine;
    if (event.content) { emittedContent = true; onChunk(event.content); }
  };

  try {
    while (!complete) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
        if (complete) break;
      }
    }
    buffer += decoder.decode();
    if (!complete && buffer.trim()) {
      for (const line of buffer.split('\n')) {
        processLine(line);
        if (complete) break;
      }
    }
    if (!complete) throw new Error('Developer Agent stream ended before its completion marker.');
    if (!emittedContent) throw new Error('Developer Agent returned an empty response.');
    return { taskId, engine: actualEngine };
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}

export interface AgentMemorySearchResult {
  id: string;
  projectId: string;
  category: string;
  content: string;
  source: string;
  privacyLevel: string;
  updatedAt: string;
}

/** Search owner-scoped project memory; the server always excludes sensitive entries. */
export async function searchAgentMemory(
  projectId: string,
  query: string,
  limit = 5,
): Promise<AgentMemorySearchResult[]> {
  const cleanProjectId = projectId.trim();
  const cleanQuery = query.trim().slice(0, 1000);
  if (!cleanProjectId || !cleanQuery) return [];
  const response = await expoFetch(apiUrl('/agent/memory/search'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: await ownerAuthorizationHeader(),
    },
    body: JSON.stringify({
      projectId: cleanProjectId,
      query: cleanQuery,
      limit: Math.max(1, Math.min(10, Math.floor(limit))),
    }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Project memory search failed (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as { memories?: unknown };
  if (!Array.isArray(body.memories)) return [];

  // Defense in depth: the Worker excludes sensitive rows, but never trust a
  // provider/cache/proxy response to preserve that invariant for the Agent.
  return body.memories.flatMap((value): AgentMemorySearchResult[] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const memory = value as Record<string, unknown>;
    if (
      typeof memory.id !== 'string' ||
      typeof memory.projectId !== 'string' || memory.projectId !== cleanProjectId ||
      typeof memory.category !== 'string' ||
      typeof memory.content !== 'string' ||
      typeof memory.source !== 'string' ||
      typeof memory.privacyLevel !== 'string' || memory.privacyLevel.trim().toLowerCase() === 'sensitive' ||
      typeof memory.updatedAt !== 'string'
    ) return [];
    return [{
      id: memory.id.slice(0, 160),
      projectId: memory.projectId,
      category: memory.category.slice(0, 80),
      content: memory.content.slice(0, 2000),
      source: memory.source.slice(0, 80),
      privacyLevel: memory.privacyLevel.slice(0, 40),
      updatedAt: memory.updatedAt.slice(0, 40),
    }];
  }).slice(0, 10);
}

/**
 * Client transcription timeout. The Worker enforces a 45s total provider
 * budget (`TRANSCRIPTION_TOTAL_BUDGET_MS`) so multi-provider fallback can
 * finish before this client deadline; keep this value comfortably above it.
 */
export const TRANSCRIPTION_TIMEOUT_MS = 60_000;

/** Single timeout budget for one cloud speech request (includes abort). */
export const SPEECH_REQUEST_TIMEOUT_MS = 22_000;

export async function transcribeAudio(
  audioBase64: string,
  format: string,
  language = '',
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TRANSCRIPTION_TIMEOUT_MS);
  try {
    const response = await expoFetch(apiUrl('/assistant/transcribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: await ownerAuthorizationHeader() },
      body: JSON.stringify({
        audioBase64,
        format,
        // Empty language enables provider detection of the language actually spoken.
        language: getTranscriptionLanguageCode(language),
      }),
      signal: controller.signal,
    });
    const result = (await response.json().catch(() => ({}))) as {
      text?: string;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(result.error ?? `Speech transcription failed (HTTP ${response.status}).`);
    }
    if (!result.text?.trim()) throw new Error('কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।');
    return result.text.trim();
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('ভয়েস ট্রান্সক্রিপশন নির্ধারিত সময়ের মধ্যে শেষ হয়নি। আবার চেষ্টা করুন।');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

const SUPPORTED_RECORDING_FORMATS = new Set(['wav', 'mp3', 'flac', 'm4a', 'ogg', 'webm', 'aac']);

/** Derive the supported transcription container format from a recorded file URI. */
export function resolveAudioFormatFromUri(recordingUri: string): string {
  const cleanUri = recordingUri.split(/[?#]/, 1)[0] ?? '';
  const ext = cleanUri.slice(cleanUri.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'mp4') return 'm4a';
  return SUPPORTED_RECORDING_FORMATS.has(ext) ? ext : 'm4a';
}

/** Read a completed Expo audio recording and send it to the server-side transcription endpoint. */
export async function transcribeRecordedAudio(
  recordingUri: string,
  language = '',
): Promise<string> {
  if (!recordingUri.trim()) throw new Error('অডিও রেকর্ডিং ফাইল পাওয়া যায়নি।');
  const audioBase64 = await FileSystem.readAsStringAsync(recordingUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  if (!audioBase64.trim()) throw new Error('রেকর্ড করা অডিও ফাঁকা। আবার চেষ্টা করুন।');
  return transcribeAudio(audioBase64, resolveAudioFormatFromUri(recordingUri), language);
}


/** Request free Fish Audio speech from the server; the API key stays server-side. */
export async function requestSpeech(text: string, language: string, voice?: string): Promise<Uint8Array> {
  const controller = new AbortController();
  let timedOut = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const timeoutError = () => new Error('Speech generation timed out. Use the device speech engine and try again.');
  const run = async (): Promise<Uint8Array> => {
    const response = await expoFetch(apiUrl('/assistant/speech'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg', Authorization: await ownerAuthorizationHeader() },
      // Badboy preset voices ("edge:<EdgeVoice>") ride along as an explicit
      // cloud voice. The worker re-validates the name before use.
      body: JSON.stringify({ text, language, ...(voice ? { voice } : {}) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Speech generation failed (HTTP ${response.status}).`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Speech service returned an empty audio file.');
    return bytes;
  };
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(timeoutError());
    }, SPEECH_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([run(), timeoutPromise]);
  } catch (error) {
    if (timedOut || controller.signal.aborted) throw timeoutError();
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export interface WebResearchSource {
  title: string;
  url: string;
  content: string;
  score: number | null;
}
export interface WebResearchResult {
  query: string;
  answer: string | null;
  results: WebResearchSource[];
  sourceCount: number;
  retrievedAt: string;
}

/** Search public web sources through the owner-authenticated server adapter. */
export async function searchWebResearch(query: string, signal?: AbortSignal): Promise<WebResearchResult> {
  const cleanQuery = query.trim().slice(0, 500);
  if (!cleanQuery) throw new Error("Research query is required.");
  const response = await expoFetch(apiUrl('/research/search'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: await ownerAuthorizationHeader(),
    },
    body: JSON.stringify({ query: cleanQuery, maxResults: 5 }),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Web research failed (HTTP ${response.status}).`);
  }
  const result = await response.json() as WebResearchResult;
  if (!Array.isArray(result.results)) throw new Error("Web research returned an invalid result.");
  return {
    query: cleanQuery,
    answer: typeof result.answer === 'string' ? result.answer.slice(0, 4000) : null,
    results: result.results.filter((item) => typeof item?.url === 'string' && item.url.startsWith('https://')).slice(0, 5),
    sourceCount: Math.min(5, result.results.length),
    retrievedAt: typeof result.retrievedAt === 'string' ? result.retrievedAt : new Date().toISOString(),
  };
}

export type OmniSearchType = 'auto' | 'web' | 'ip' | 'domain' | 'email';

/** Search live web info, IP/domain OSINT, or email leaks through the Worker omniSearch route. */
export async function searchOmni(query: string, type: OmniSearchType = 'auto', signal?: AbortSignal): Promise<Record<string, unknown>> {
  const cleanQuery = query.trim().slice(0, 500);
  if (!cleanQuery) throw new Error('Omni search query is required.');
  const response = await expoFetch(apiUrl('/research/omni'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: await ownerAuthorizationHeader(),
    },
    body: JSON.stringify({ query: cleanQuery, type }),
    signal,
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof body.error === 'string'
      ? body.error
      : body.error && typeof body.error === 'object' && typeof (body.error as { message?: unknown }).message === 'string'
        ? (body.error as { message: string }).message
        : `Omni search failed (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return body;
}

export interface IntegrationProviderStatus {
  configured: boolean;
  mode: string;
}
export interface AssistantIntegrationStatus {
  research: IntegrationProviderStatus;
  homeAssistant: IntegrationProviderStatus;
  slack: IntegrationProviderStatus;
  discord: IntegrationProviderStatus;
  googleCalendar: IntegrationProviderStatus;
  telegram: IntegrationProviderStatus;
  writesRequireOwnerApproval: boolean;
  providerSecretsStayServerSide: boolean;
}

export interface GithubOAuthConfig {
  enabled: boolean;
  clientId: string | null;
}

export interface GithubOAuthStatus {
  enabled: boolean;
  connected: boolean;
  login?: string;
  scopes?: string;
  updatedAt?: string;
}

/** Optional GitHub OAuth connection (alternative to the phone SecureStore PAT). */
export async function getGithubOAuthConfig(): Promise<GithubOAuthConfig> {
  return requestOwnerJson<GithubOAuthConfig>('/github/oauth/config', 'GET');
}

export async function startGithubOAuth(): Promise<{ authorizeUrl: string }> {
  return requestOwnerJson<{ authorizeUrl: string }>('/github/oauth/start', 'GET');
}

export async function getGithubOAuthStatus(): Promise<GithubOAuthStatus> {
  return requestOwnerJson<GithubOAuthStatus>('/github/oauth/status', 'GET');
}

export async function disconnectGithubOAuth(): Promise<{ connected: false }> {
  return requestOwnerJson<{ connected: false }>('/github/oauth/disconnect', 'POST', {});
}

/** Read only provider readiness flags; never returns tokens or credential metadata. */
export async function getIntegrationStatus(): Promise<AssistantIntegrationStatus> {
  const response = await expoFetch(apiUrl('/integrations/status'), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: await ownerAuthorizationHeader(),
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Integration status failed (HTTP ${response.status}).`);
  }
  const body = await response.json() as { integrations?: AssistantIntegrationStatus };
  if (!body.integrations || typeof body.integrations !== 'object') {
    throw new Error('Integration status response is invalid.');
  }
  return body.integrations;
}


export interface DiscordMessage {
  id: string;
  timestamp: string;
  author: string;
  content: string;
}

/** Read a bounded Discord channel history through the server-side bot adapter. */
export async function getDiscordMessages(channelId: string, signal?: AbortSignal): Promise<DiscordMessage[]> {
  const cleanChannelId = channelId.trim();
  if (!/^\d{17,20}$/.test(cleanChannelId)) throw new Error("A valid Discord channel ID is required.");
  const response = await expoFetch(
    apiUrl(`/integrations/discord/messages?channel=${encodeURIComponent(cleanChannelId)}`),
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: await ownerAuthorizationHeader(),
      },
      signal,
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Discord history failed (HTTP ${response.status}).`);
  }
  const body = await response.json() as { messages?: DiscordMessage[] };
  if (!Array.isArray(body.messages)) throw new Error("Discord returned an invalid message list.");
  return body.messages.slice(0, 20).filter((item) =>
    typeof item?.id === "string" && typeof item.timestamp === "string"
    && typeof item.author === "string" && typeof item.content === "string"
  );
}


export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  location: string | null;
  htmlLink: string | null;
}

/** Read a bounded list of upcoming primary-calendar events via the authenticated Worker. */
export async function getCalendarEvents(timeMin = new Date().toISOString(), signal?: AbortSignal): Promise<CalendarEvent[]> {
  const parsed = Date.parse(timeMin);
  if (!Number.isFinite(parsed) || !timeMin.endsWith("Z")) throw new Error("Calendar time must be a UTC ISO-8601 timestamp.");
  const response = await expoFetch(
    apiUrl(`/integrations/google-calendar/events?timeMin=${encodeURIComponent(timeMin)}`),
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: await ownerAuthorizationHeader(),
      },
      signal,
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Calendar request failed (HTTP ${response.status}).`);
  }
  const body = await response.json() as { events?: CalendarEvent[] };
  if (!Array.isArray(body.events)) throw new Error("Google Calendar returned an invalid event list.");
  return body.events.slice(0, 20).filter((item) =>
    typeof item?.id === "string" && typeof item.summary === "string"
    && typeof item.start === "string" && typeof item.end === "string"
    && (item.location === null || typeof item.location === "string")
    && (item.htmlLink === null || (typeof item.htmlLink === "string" && item.htmlLink.startsWith("https://calendar.google.com/")))
  );
}


export interface SlackMessage {
  timestamp: string;
  user: string;
  text: string;
}

/** Read a bounded Slack channel history through the owner-authenticated Worker. */
export async function getSlackMessages(channelId: string, signal?: AbortSignal): Promise<SlackMessage[]> {
  const cleanChannelId = channelId.trim();
  if (!/^[A-Z0-9]{6,32}$/.test(cleanChannelId)) throw new Error("A valid Slack channel ID is required.");
  const response = await expoFetch(
    apiUrl(`/integrations/slack/history?channel=${encodeURIComponent(cleanChannelId)}`),
    {
      method: "GET",
      headers: { Accept: "application/json", Authorization: await ownerAuthorizationHeader() },
      signal,
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Slack history failed (HTTP ${response.status}).`);
  }
  const body = await response.json() as { messages?: SlackMessage[] };
  if (!Array.isArray(body.messages)) throw new Error("Slack returned an invalid message list.");
  return body.messages.slice(0, 20).filter((item) =>
    typeof item?.timestamp === "string" && typeof item.user === "string" && typeof item.text === "string"
  );
}

export interface HomeAssistantState {
  entityId: string;
  state: string;
  friendlyName: string | null;
}

/** Read a bounded Home Assistant entity-state list through the authenticated Worker. */
export async function getHomeAssistantStates(signal?: AbortSignal): Promise<HomeAssistantState[]> {
  const response = await expoFetch(apiUrl("/integrations/home-assistant/states"), {
    method: "GET",
    headers: { Accept: "application/json", Authorization: await ownerAuthorizationHeader() },
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Home Assistant request failed (HTTP ${response.status}).`);
  }
  const body = await response.json() as { states?: HomeAssistantState[] };
  if (!Array.isArray(body.states)) throw new Error("Home Assistant returned an invalid state list.");
  return body.states.slice(0, 100).filter((item) =>
    typeof item?.entityId === "string" && typeof item.state === "string"
    && (item.friendlyName === null || typeof item.friendlyName === "string")
  );
}
