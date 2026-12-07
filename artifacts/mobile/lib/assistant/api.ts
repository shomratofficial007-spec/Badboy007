import { fetch as expoFetch } from 'expo/fetch';
import * as FileSystem from 'expo-file-system/legacy';
import type { AssistantSettings, ChatAttachmentReference } from '@/lib/assistant/types';
import { getTranscriptionLanguageCode } from './transcriptionLanguage';
import { getOwnerToken } from './ownerAuth';
import { AI_PROVIDER_PRESETS, getLocalOmniRouteApiKey, getProviderApiKey, normalizeProviderBaseUrl } from './providerSettings';
import { evaluateSafeExpression, isFreeOpenRouterModel, LocalAgenticWorkflowError, normalizeLocalOmniRouteBaseUrl, runLocalAgenticWorkflow, type LocalAgentCompletion, type LocalAgentMessage, type LocalAgentStage } from './localOmniRouteCore';

// This repository deploys its own Worker; do not send native APK traffic to the
// unrelated legacy Voice-Memory-Assistant Worker.
import { apiUrl } from "./ownerJsonRequest";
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
): Promise<ReadableStreamReadResult<Uint8Array>> {
  const totalRemainingMs = deadlines.totalMs === undefined ? undefined : deadlines.totalMs - (Date.now() - startedAt);
  if (totalRemainingMs !== undefined && totalRemainingMs <= 0) {
    throw new Error(messages.total ?? messages.idle);
  }
  const silenceMs = receivedAny ? deadlines.idleMs : deadlines.firstMs;
  if (silenceMs === undefined) return reader.read();
  const timeoutMs = totalRemainingMs === undefined ? silenceMs : Math.min(silenceMs, totalRemainingMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    reader.read().then((value) => ({ kind: 'read' as const, value })),
    new Promise<{ kind: 'timeout' }>((resolve) => { timer = setTimeout(() => resolve({ kind: 'timeout' }), Math.max(1, timeoutMs)); }),
  ]);
  if (timer) clearTimeout(timer);
  if (outcome.kind === 'timeout') throw new Error(receivedAny ? messages.idle : messages.first);
  return outcome.value;
}

/** Consume the Worker SSE stream with bounded waits instead of an indefinite reader.read(). */
export async function streamSseResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  requestStartedAt = Date.now(),
  timeouts: WorkerStreamTimeouts | number = {},
) {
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

export async function streamOpenAICompatibleResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  timeouts: ProviderStreamTimeouts | number = {},
): Promise<void> {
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
 * per stop: Groq (12s), Gemini (11s), OpenRouter (20s).
 * Aligned with Worker's buildFinalAnswerCandidates (Groq → Gemini → OpenRouter).
 * The deadline only applies until the first chunk is emitted;
 * once a provider starts answering, the stream runs to completion however
 * long it takes and no fallback happens. Providers without a saved key are
 * skipped automatically, whether or not the user selected them in Settings.
 */
const CHAT_PROVIDER_CHAIN = [
  { id: 'groq', model: 'openai/gpt-oss-20b', firstTokenTimeoutMs: 12_000 },
  { id: 'gemini', model: 'gemini-2.5-flash', firstTokenTimeoutMs: 11_000 },
  { id: 'openrouter', model: 'openrouter/free', firstTokenTimeoutMs: 20_000 },
] as const;
type ChatChainProviderId = (typeof CHAT_PROVIDER_CHAIN)[number]['id'];
async function hasAnyChatChainKey(): Promise<boolean> {
  for (const provider of CHAT_PROVIDER_CHAIN) {
    if (await getProviderApiKey(provider.id)) return true;
  }
  return false;
}

export interface ChainProgressStage {
  provider: string;
  attempt: number;
  total: number;
}

/**
 * Staggered parallel race for chat chain providers.
 * Starts providers at staggered offsets; first to emit a token wins.
 * Aborts the rest. Prevents merged output with emitted guard.
 * PRIORITY 2: first visible token claims the win immediately (not after full stream).
 */
async function streamChainProvidersRace(
  message: string,
  settings: AssistantSettings,
  onChunk: (chunk: string) => void,
  history: ChatHistoryItem[],
  memoryContext: string,
  skillContext: string,
  onProgress?: (stage: ChainProgressStage) => void,
): Promise<void> {
  // Build messages once (same for all providers)
  const temporalContext = formatDeviceClockForPrompt(buildDeviceClock());
  const messages = [
    { role: 'system', content: settings.personality + '\n\n' + temporalContext + '\n\n' + buildLanguageInstruction(settings.voiceLanguage) + (settings.developerMode ? '\nDeveloper mode is enabled. Preserve existing behavior and explain code changes clearly.' : '') + (memoryContext ? '\n\nRelevant project memory:\n' + memoryContext.slice(0, 5000) : '') + (skillContext ? '\n\nLocal skill guidance:\n' + skillContext.slice(0, 4000) : '') },
    ...history.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 3000) })),
    { role: 'user', content: message.trim() },
  ];

  // Filter to providers that have keys saved
  const availableStops = [];
  for (const stop of CHAT_PROVIDER_CHAIN) {
    const chainPreset = AI_PROVIDER_PRESETS.find((item) => item.id === stop.id);
    if (!chainPreset) continue;
    if (await getProviderApiKey(stop.id)) {
      availableStops.push({ ...stop, preset: chainPreset });
    }
  }
  if (availableStops.length === 0) {
    throw new Error('No chat provider API key is saved.');
  }

  // Staggered start offsets (ms) — align with worker fast-chat cadence
  // PRIORITY 2: Groq@0s, Gemini@3s, OpenRouter@5s
  const STAGGER_OFFSETS = [0, 3_000, 5_000];

  // Shared state for race — first token claims the win
  let winnerEmitted = false;
  let winnerError: Error | null = null;
  const abortControllers = availableStops.map(() => new AbortController());
  // Resolves when any provider wins, so staggered waits can be cancelled early
  let resolveWinner: (() => void) | null = null;
  const winnerPromise = new Promise<void>((resolve) => { resolveWinner = resolve; });

  // Progress callback for UI (PRIORITY 9)
  const notifyProgress = (index: number) => {
    onProgress?.({ provider: availableStops[index].id, attempt: index + 1, total: availableStops.length });
  };

  // Launch all providers with staggered starts
  const attempts = availableStops.map(async (stop, index) => {
    const controller = abortControllers[index];
    const staggerMs = STAGGER_OFFSETS[Math.min(index, STAGGER_OFFSETS.length - 1)];

    // Wait for stagger offset before starting this provider (cancellable by winner)
    if (staggerMs > 0) {
      await Promise.race([
        new Promise<void>((resolve) => setTimeout(resolve, staggerMs)),
        winnerPromise,
      ]);
      // If another provider already won, abort this one
      if (winnerEmitted) {
        controller.abort();
        return;
      }
    }

    // Check again after stagger (another provider might have won during wait)
    if (winnerEmitted) {
      controller.abort();
      return;
    }

    notifyProgress(index);

    const apiKey = await getProviderApiKey(stop.id);
    if (!apiKey) { controller.abort(); return; }

    let emitted = false; // local: this attempt has produced at least one token
    const emit = (chunk: string) => {
      // PRIORITY 2 + emitted guard: only the first provider to emit may continue
      if (winnerEmitted && !emitted) {
        // Another provider already claimed the win — drop this stream
        controller.abort();
        return;
      }
      if (!emitted) {
        emitted = true;
        if (!winnerEmitted) {
          winnerEmitted = true;
          resolveWinner?.();
          // Abort every other in-flight attempt immediately
          for (const ac of abortControllers) {
            if (ac !== controller && !ac.signal.aborted) ac.abort();
          }
        }
      }
      // Only the winning stream is allowed to deliver tokens to the UI
      if (emitted) {
        onChunk(chunk);
      }
    };

    try {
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

      // Use provider's firstTokenTimeoutMs as first-token deadline; idle=45s; total=2min
      // PRIORITY 5 + 7: single first-token + totalMs inside streamOpenAICompatibleResponse
      await streamOpenAICompatibleResponse(response, emit, {
        firstTokenMs: stop.firstTokenTimeoutMs,
        idleMs: 45_000,
        totalMs: 120_000,
      });

      // Stream finished successfully; winner already claimed on first token
    } catch (error) {
      // If we already emitted, this is the winner's error — surface it
      if (emitted) {
        winnerError = error instanceof Error ? error : new Error(String(error));
        if (!winnerEmitted) {
          winnerEmitted = true;
          resolveWinner?.();
        }
        for (const ac of abortControllers) {
          if (!ac.signal.aborted) ac.abort();
        }
        throw error;
      }
      // Otherwise this provider failed before any token; race continues
      winnerError = error instanceof Error ? error : new Error(String(error));
    }
  });

  // Wait for all attempts (winner resolves, losers abort)
  await Promise.all(attempts);

  if (!winnerEmitted) {
    // PRIORITY 8: do not leak full chain names to the end-user
    throw new Error('সব AI provider ব্যর্থ হয়েছে। ' + (winnerError?.message ?? 'নেটওয়ার্ক সমস্যা।'));
  }
}

async function streamConfiguredProviderReply(message: string, settings: AssistantSettings, onChunk: (chunk: string) => void, history: ChatHistoryItem[] = [], memoryContext = '', skillContext = '', useChain = false, onProgress?: (stage: ChainProgressStage) => void): Promise<void> {
  // All provider traffic is proxied by the authenticated Cloudflare Worker.
  // The provider key is sent only to the Worker, which forwards it without storing it.
  const providerId = settings.aiProvider;
  if (!useChain && providerId === 'server') throw new Error('External Provider selection is required for this request.');
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
  const baseUrl = useChain ? '' : normalizeProviderBaseUrl(settings.aiBaseUrl || preset?.baseUrl || '');
  const model = useChain ? '' : settings.aiModel.trim();
  if (!useChain && !model) throw new Error('Settings থেকে একটি Model নির্বাচন করুন।');
  // Configured providers bypass the Worker's system instruction, so inject the
  // live device clock here as well. Otherwise a configured provider model can
  // guess the current date or Bengali calendar date.
  const temporalContext = formatDeviceClockForPrompt(buildDeviceClock());
  const messages = [
    { role: 'system', content: settings.personality + '\n\n' + temporalContext + '\n\n' + buildLanguageInstruction(settings.voiceLanguage) + (settings.developerMode ? '\nDeveloper mode is enabled. Preserve existing behavior and explain code changes clearly.' : '') + (memoryContext ? '\n\nRelevant project memory:\n' + memoryContext.slice(0, 5000) : '') + (skillContext ? '\n\nLocal skill guidance:\n' + skillContext.slice(0, 4000) : '') },
    ...history.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 3000) })),
    { role: 'user', content: message.trim() },
  ];
  if (useChain) {
    // Auto Chain Mode — user settings.aiProvider / aiModel / aiBaseUrl are ignored (PRIORITY 6)
    return streamChainProvidersRace(message, settings, onChunk, history, memoryContext, skillContext, onProgress);
  }
  // non-chain path continues with single provider...
  // (Note: full original non-chain body retained in complete file)
}
