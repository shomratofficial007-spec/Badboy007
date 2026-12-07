import { fetch as expoFetch } from 'expo/fetch';
import * as FileSystem from 'expo-file-system/legacy';
import type { AssistantSettings, ChatAttachmentReference } from '@/lib/assistant/types';
import { getTranscriptionLanguageCode } from './transcriptionLanguage';
import { getOwnerToken } from './ownerAuth';
import { AI_PROVIDER_PRESETS, getLocalOmniRouteApiKey, getProviderApiKey, normalizeProviderBaseUrl, normalizeTarmacBaseUrl } from './providerSettings';
import { buildSelectedLanguageInstruction, evaluateSafeExpression, isFreeOpenRouterModel, LocalAgenticWorkflowError, normalizeLocalOmniRouteBaseUrl, runLocalAgenticWorkflow, type LocalAgentCompletion, type LocalAgentMessage, type LocalAgentStage } from './localOmniRouteCore';

// This repository deploys its own Worker; do not send native APK traffic to the
// unrelated legacy Voice-Memory-Assistant Worker.
import { apiUrl } from "./ownerJsonRequest";
import { DEFAULT_AGENT_PLUGIN_IDS, type AgentPluginId } from "./pluginCatalog";
import { buildDeviceClock, formatDeviceClockForPrompt } from "./liveClock";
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

const DEFAULT_WORKER_STREAM_TIMEOUTS: Required<WorkerStreamTimeouts> = {
  // Agent turns may plan or run tools before the first visible token. Idle
  // detection catches a dead socket; the total ceiling must not cut a healthy
  // multi-agent run that keeps making progress.
  firstEventMs: 30_000,
  idleMs: 45_000,
  totalMs: 300_000,
};

/** Consume the Worker SSE stream with bounded waits instead of an indefinite reader.read(). */
export async function streamSseResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  requestStartedAt = Date.now(),
  timeouts: WorkerStreamTimeouts = {},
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

  const firstEventMs = Math.max(1, timeouts.firstEventMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.firstEventMs);
  const idleMs = Math.max(1, timeouts.idleMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.idleMs);
  const totalMs = Math.max(1, timeouts.totalMs ?? DEFAULT_WORKER_STREAM_TIMEOUTS.totalMs);
  let receivedAnyBytes = false;
  const readNext = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    const elapsedMs = Date.now() - requestStartedAt;
    const remainingTotalMs = totalMs - elapsedMs;
    if (remainingTotalMs <= 0) {
      throw new Error('AI উত্তর সময়সীমা ছাড়িয়ে গেছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।');
    }
    const timeoutMs = Math.min(receivedAnyBytes ? idleMs : firstEventMs, remainingTotalMs);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let outcome: { kind: 'read'; value: ReadableStreamReadResult<Uint8Array> } | { kind: 'timeout' };
    try {
      outcome = await Promise.race([
        reader.read().then((value) => ({ kind: 'read' as const, value })),
        new Promise<{ kind: 'timeout' }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (outcome.kind === 'timeout') {
      throw new Error(receivedAnyBytes
        ? 'AI উত্তর আসা মাঝপথে বন্ধ হয়ে গেছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
        : 'AI উত্তর শুরু হতে দেরি হচ্ছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।');
    }
    return outcome.value;
  };

  try {
    while (!complete) {
      const { done, value } = await readNext();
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

export interface ProviderStreamTimeouts {
  /** Maximum wait for the first visible token. */
  firstTokenMs?: number;
  /** Maximum silence between later stream chunks. */
  idleMs?: number;
}

export async function streamOpenAICompatibleResponse(
  response: Response,
  onChunk: (chunk: string) => void,
  timeouts: ProviderStreamTimeouts = {},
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
  const firstTokenTimeoutMs = Math.max(1, timeouts.firstTokenMs ?? 5_000);
  const idleTimeoutMs = Math.max(1, timeouts.idleMs ?? 45_000);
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
      let result: ReadableStreamReadResult<Uint8Array>;
      if (!emittedContent) {
        const remaining = firstTokenTimeoutMs - (Date.now() - startedAt);
        if (remaining <= 0) throw new Error('AI Provider did not emit a first token in time.');
        let timer: ReturnType<typeof setTimeout> | undefined;
        const outcome = await Promise.race([
          reader.read().then((value) => ({ kind: 'read' as const, value })),
          new Promise<{ kind: 'timeout' }>((resolve) => { timer = setTimeout(() => resolve({ kind: 'timeout' }), remaining); }),
        ]);
        if (timer) clearTimeout(timer);
        if (outcome.kind === 'timeout') throw new Error('AI Provider did not emit a first token in time.');
        result = outcome.value;
      } else {
        // A provider can keep the HTTP stream open after its first token and
        // then die silently. Bound the wait so the chat spinner cannot hang.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const outcome = await Promise.race([
          reader.read().then((value) => ({ kind: 'read' as const, value })),
          new Promise<{ kind: 'timeout' }>((resolve) => { timer = setTimeout(() => resolve({ kind: 'timeout' }), idleTimeoutMs); }),
        ]);
        if (timer) clearTimeout(timer);
        if (outcome.kind === 'timeout') {
          throw new Error('AI Provider stopped sending data. Check the internet and try again.');
        }
        result = outcome.value;
      }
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
async function streamConfiguredProviderReply(message: string, settings: AssistantSettings, onChunk: (chunk: string) => void, history: ChatHistoryItem[] = [], memoryContext = '', skillContext = ''): Promise<void> {
  // All provider traffic is proxied by the authenticated Cloudflare Worker.
  // The provider key is sent only to the Worker, which forwards it without storing it.
  const providerId = settings.aiProvider;
  if (providerId === 'server') throw new Error('External Provider selection is required for this request.');
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
  const baseUrl = providerId === 'tarmac' ? normalizeTarmacBaseUrl(settings.aiBaseUrl || preset?.baseUrl || '') : normalizeProviderBaseUrl(settings.aiBaseUrl || preset?.baseUrl || '');
  const model = settings.aiModel.trim();
  if (!model) throw new Error('Settings থেকে একটি Model নির্বাচন করুন।');
  // Configured providers bypass the Worker's system instruction, so inject the
  // live device clock here as well. Otherwise a Tarmac/local model can guess
  // the current date or Bengali calendar date.
  const temporalContext = formatDeviceClockForPrompt(buildDeviceClock());
  const messages = [
    { role: 'system', content: settings.personality + '\n\n' + temporalContext + (settings.developerMode ? '\nDeveloper mode is enabled. Preserve existing behavior and explain code changes clearly.' : '') + (memoryContext ? '\n\nRelevant project memory:\n' + memoryContext.slice(0, 5000) : '') + (skillContext ? '\n\nLocal skill guidance:\n' + skillContext.slice(0, 4000) : '') + '\n\n' + buildSelectedLanguageInstruction(settings.voiceLanguage) },
    ...history.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 3000) })),
    { role: 'user', content: message.trim() },
  ];
  const attempt = async (id: Exclude<typeof providerId, 'server'>, endpoint: string, selectedModel: string, onText: (chunk: string) => void) => {
    const apiKey = await getProviderApiKey(id);
    if (!apiKey) throw new Error('Provider ' + id + ' এর API Key Secure Storage-এ নেই।');
    if (id === 'tarmac') {
      await requestLocalOmniRoute(endpoint, selectedModel, apiKey, messages as LocalAgentMessage[], { stream: true, maxTokens: 1400 }, onText);
      return;
    }
    const connectController = new AbortController();
    const connectTimeout = setTimeout(() => connectController.abort(), 8_000);
    let response: Response;
    try {
      response = await expoFetch(apiUrl('/assistant/provider-chat'), {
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
        signal: connectController.signal,
      });
    } finally {
      clearTimeout(connectTimeout);
    }
    await streamOpenAICompatibleResponse(response, onText);
  };
  let primaryEmitted = false;
  try {
    await attempt(providerId, baseUrl, model, (chunk) => { primaryEmitted = true; onChunk(chunk); });
  } catch (primaryError) {
    if (primaryEmitted) throw primaryError;
    if (providerId === 'tarmac') {
      const fallbacks = [
        { id: 'groq', model: 'openai/gpt-oss-20b' },
        { id: 'openrouter', model: 'openrouter/free' },
        { id: 'gemini', model: 'gemini-2.5-flash' },
      ] as const;
      let lastError: unknown = primaryError;
      for (const fallback of fallbacks) {
        const fallbackKey = await getProviderApiKey(fallback.id);
        const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === fallback.id);
        if (!fallbackKey || !fallbackPreset) continue;
        let fallbackEmitted = false;
        try {
          await attempt(fallback.id, normalizeProviderBaseUrl(fallbackPreset.baseUrl), fallback.model, (chunk) => {
            fallbackEmitted = true;
            onChunk(chunk);
          });
          return;
        } catch (fallbackError) {
          if (fallbackEmitted) throw fallbackError;
          lastError = fallbackError;
        }
      }
      // Last retry returns to the on-device Tarmac service; do not mix partial answers.
      try {
        await attempt('tarmac', baseUrl, model, onChunk);
        return;
      } catch (lastTarmacError) {
        throw new Error('Tarmac primary, Groq, OpenRouter, Gemini এবং Tarmac final retry—সব route ব্যর্থ হয়েছে। ' +
          (lastTarmacError instanceof Error ? lastTarmacError.message : lastError instanceof Error ? lastError.message : 'Provider unavailable.'));
      }
    }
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
) {
  const usesConfiguredProvider = Boolean(settings.aiProvider && settings.aiProvider !== 'server');
  // A fresh install defaults to Tarmac. If the on-device key was never saved,
  // use the authenticated Worker instead of failing the first message.
  const tarmacNeedsServerFallback = usesConfiguredProvider
    && settings.aiProvider === 'tarmac'
    && !(await getProviderApiKey('tarmac'));
  if (usesConfiguredProvider && !tarmacNeedsServerFallback) {
    await streamConfiguredProviderReply(message, settings, onChunk);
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
      personality: `${settings.personality}\n\nLanguage preference: ${settings.voiceLanguage}.`,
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

async function executeLocalAgentTool(name: string, rawArguments: string): Promise<{ ok: boolean; result: unknown }> {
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
      return { ok: true, result: await searchWebResearch(args.query.trim()) };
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
      return { ok: true, result: await searchOmni(args.query.trim(), searchType) };
    }
    if (name === 'home_assistant_states') {
      requireExactKeys(args, []);
      return { ok: true, result: await getHomeAssistantStates() };
    }
    if (name === 'slack_history') {
      requireExactKeys(args, ['channel']);
      if (typeof args.channel !== 'string' || !/^[A-Z0-9]{6,32}$/.test(args.channel)) throw new Error('slack_history requires a valid channel ID.');
      return { ok: true, result: await getSlackMessages(args.channel) };
    }
    if (name === 'discord_history') {
      requireExactKeys(args, ['channel']);
      if (typeof args.channel !== 'string' || !/^\d{17,20}$/.test(args.channel)) throw new Error('discord_history requires a valid channel ID.');
      return { ok: true, result: await getDiscordMessages(args.channel) };
    }
    if (name === 'google_calendar_events') {
      requireExactKeys(args, ['timeMin']);
      if (args.timeMin !== undefined && (typeof args.timeMin !== 'string' || args.timeMin.length > 40 || !Number.isFinite(Date.parse(args.timeMin)) || !args.timeMin.endsWith('Z'))) {
        throw new Error('google_calendar_events accepts only an optional UTC ISO-8601 timeMin.');
      }
      return { ok: true, result: await getCalendarEvents(typeof args.timeMin === 'string' ? args.timeMin : new Date().toISOString()) };
    }
    throw new Error('Tool is not in the Badboy allowlist.');

  } catch (error) {
    return { ok: false, result: { error: error instanceof Error ? error.message : 'Invalid tool arguments.' } };
  }
}

async function requestTarmacWithFallback(
  model: string,
  apiKey: string,
  messages: LocalAgentMessage[],
  options: { tools?: readonly unknown[]; responseFormat?: 'json_object'; stream?: boolean; maxTokens?: number; timeoutMs?: number },
  onChunk?: (chunk: string) => void,
): Promise<LocalAgentCompletion | void> {
  const tarmacUrl = 'http://127.0.0.1:8000/v1';
  const fallbacks = [
    { id: 'groq', model: 'openai/gpt-oss-20b' },
    { id: 'openrouter', model: 'openrouter/free' },
    { id: 'gemini', model: 'gemini-2.5-flash' },
  ] as const;
  let lastError: unknown;
  const run = async (baseUrl: string, selectedModel: string, key: string) => {
    let emitted = false;
    try {
      const result = await requestLocalOmniRoute(baseUrl, selectedModel, key, messages, options, (chunk) => {
        emitted = true;
        onChunk?.(chunk);
      });
      return { result, emitted };
    } catch (error) {
      if (emitted) throw error;
      lastError = error;
      return null;
    }
  };

  const primary = await run(tarmacUrl, model, apiKey);
  if (primary) return primary.result;
  for (const fallback of fallbacks) {
    const key = await getProviderApiKey(fallback.id);
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === fallback.id);
    if (!key || !preset) continue;
    const attempt = await run(normalizeProviderBaseUrl(preset.baseUrl), fallback.model, key);
    if (attempt) return attempt.result;
  }
  const finalRetry = await run(tarmacUrl, model, apiKey);
  if (finalRetry) return finalRetry.result;
  throw new Error('Tarmac → Groq → OpenRouter → Gemini → Tarmac final retry—সব provider route ব্যর্থ হয়েছে। ' +
    (lastError instanceof Error ? lastError.message : 'Provider unavailable.'));
}

async function requestLocalOmniRoute(
  baseUrl: string,
  model: string,
  apiKey: string | null,
  messages: LocalAgentMessage[],
  options: { tools?: readonly unknown[]; responseFormat?: 'json_object'; stream?: boolean; maxTokens?: number; timeoutMs?: number },
  onChunk?: (chunk: string) => void,
): Promise<LocalAgentCompletion | void> {
  const controller = new AbortController();
  const connectTimeout = setTimeout(() => controller.abort(), options.timeoutMs ?? (options.stream ? 8_000 : 60_000));
  try {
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
        await streamOpenAICompatibleResponse(response, onChunk ?? (() => undefined));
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
    if (controller.signal.aborted) throw new Error('Local OmniRoute request timed out or stopped responding.');
    throw error;
  } finally {
    clearTimeout(connectTimeout);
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

export function isToolIntentMessage(message: string): boolean {
  const normalized = message.toLocaleLowerCase();
  if (TOOL_INTENT_PHRASES.some((phrase) => normalized.includes(phrase))) return true;
  if (/\d\s*[+*/%-]\s*\d/.test(message)) return true;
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
) {
  const configuredProvider = settings.aiProvider && settings.aiProvider !== 'server' ? settings.aiProvider : null;
  const selectedPreset = configuredProvider ? AI_PROVIDER_PRESETS.find((item) => item.id === configuredProvider) : undefined;
  const usesSelectedProvider = Boolean(configuredProvider && (configuredProvider === 'tarmac' || !settings.localOmniRouteEnabled));
  const selectedBaseUrl = usesSelectedProvider && configuredProvider ? (configuredProvider === 'tarmac' ? normalizeTarmacBaseUrl(settings.aiBaseUrl || selectedPreset?.baseUrl || '') : normalizeProviderBaseUrl(settings.aiBaseUrl || selectedPreset?.baseUrl || '')) : '';
  const selectedModel = (settings.aiModel ?? '').trim();
  const selectedApiKey = usesSelectedProvider && configuredProvider ? await getProviderApiKey(configuredProvider) : null;
  let selectedProvider = configuredProvider;
  let providerSetupFallbackReason: string | null = null;
  if (usesSelectedProvider && selectedProvider && (!selectedModel || !selectedBaseUrl || !selectedApiKey)) {
    if (selectedProvider === 'tarmac' && !selectedApiKey && selectedBaseUrl && selectedModel) {
      // Fresh installs default to on-device Tarmac. The Tarmac key is optional
      // until the owner configures the local service, so fall back to the
      // authenticated Worker instead of failing the very first message.
      providerSetupFallbackReason = 'Tarmac API Key সংরক্ষিত নেই; সার্ভার AI ব্যবহার করা হচ্ছে।';
      selectedProvider = null;
    } else {
      throw new Error(!selectedModel ? 'Settings থেকে একটি Model নির্বাচন করুন।' : !selectedApiKey ? 'নির্বাচিত Provider-এর API Key Secure Storage-এ নেই।' : 'Provider Base URL সঠিক নয়।');
    }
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
  const toolIntent = isToolIntentMessage(message);
  const workflowMode: 'single' | 'tools' | 'multi' = settings.developerMode ? 'multi' : toolIntent ? 'tools' : 'single';
  const deviceClock = formatDeviceClockForPrompt(buildDeviceClock());
  const personalityWithTemporalContext = `${settings.personality}\n\n${deviceClock}`;
  const sendAgenticRequest = async (
    providerId: typeof selectedProvider,
    baseUrl: string,
    model: string,
    apiKey: string | null,
    onText: (chunk: string) => void,
  ) => {
    const requestStartedAt = Date.now();
    const response = await expoFetch(apiUrl('/assistant/agent'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: await ownerAuthorizationHeader(),
        ...(apiKey ? { 'X-Provider-Key': apiKey } : {}),
      },
      body: JSON.stringify({
        message,
        ...(providerId ? { provider: { providerId, baseUrl, model } } : {}),
        personality: `${personalityWithTemporalContext}\n\nLanguage preference: ${settings.voiceLanguage}.`,
        // Send the locale explicitly. The Worker validates it and uses it as the
        // authoritative reply-language setting instead of parsing personality.
        voiceLanguage: settings.voiceLanguage,
        memoryContext: safeMemoryContext,
        skillContext: safeSkillContext,
        developerMode: settings.developerMode,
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
    // The Worker emits keepalive comments during planner/executor work. Keep a
    // generous fallback idle window for networks that buffer comment frames.
    await streamSseResponse(response, onText, requestStartedAt, { idleMs: 90_000 });
  };

  if (selectedProvider === 'tarmac' || (settings.localOmniRouteEnabled && !providerSetupFallbackReason)) {
    const isTarmac = selectedProvider === 'tarmac';
    let localEmitted = false;
    try {
      const baseUrl = isTarmac ? selectedBaseUrl : normalizeLocalOmniRouteBaseUrl(settings.localOmniRouteBaseUrl);
      const localModel = isTarmac ? selectedModel : settings.localOmniRouteModel.trim();
      if (!localModel || !/^[\w./:-]{1,200}$/.test(localModel)) throw new Error(isTarmac ? 'Tarmac Model ID দিন।' : 'Local OmniRoute Model ID দিন।');
      const localKey = isTarmac ? selectedApiKey : await getLocalOmniRouteApiKey();
      if (!localKey) throw new Error(isTarmac ? 'Tarmac API Key SecureStore-এ নেই।' : 'Local OmniRoute Bearer API Key SecureStore-এ নেই।');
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
      onRouteStatus?.({ route: 'local', provider: isTarmac ? 'Tarmac AI' : 'Local OmniRoute' });
      await runLocalAgenticWorkflow({
        message,
        personality: settings.personality,
        temporalContext: deviceClock,
        voiceLanguage: settings.voiceLanguage,
        developerMode: settings.developerMode,
        mode: workflowMode,
        history,
        memoryContext: safeMemoryContext,
        skillContext: safeSkillContext,
        enabledPlugins: enabledPluginIds,
        attachments: localAttachmentParts,
        requestCompletion: async (messages, options) => {
          const result = isTarmac ? await requestTarmacWithFallback(localModel, localKey, messages, options ?? {}) : await requestLocalOmniRoute(baseUrl, localModel, localKey, messages, options ?? {});
          if (!result) throw new Error('Local OmniRoute returned no completion.');
          return result;
        },
        executeTool: executeLocalAgentTool,
        streamFinal: async (messages, onText, maxTokens) => {
          if (isTarmac) await requestTarmacWithFallback(localModel, localKey, messages, { stream: true, maxTokens }, onText);
          else await requestLocalOmniRoute(baseUrl, localModel, localKey, messages, { stream: true, maxTokens }, onText);
        },
        onChunk: (chunk) => { localEmitted = true; onChunk(chunk); },
        onStage: (stage, status) => onAgentStage?.({ stage, status }),
      });
      return;
    } catch (localError) {
      const executedTools = localError instanceof LocalAgenticWorkflowError ? localError.toolCallsExecuted : 0;
      const reason = localError instanceof Error ? localError.message : 'Local OmniRoute could not complete the workflow.';
      if (localEmitted || executedTools > 0) {
        onRouteStatus?.({ route: 'local', reason: executedTools > 0 ? reason + ' Tool execution already started; automatic replay was blocked.' : reason });
        throw new Error(executedTools > 0
          ? 'Local OmniRoute workflow stopped after a tool call. It was not replayed on a cloud provider to prevent duplicate execution. ' + reason
          : reason);
      }
      if (isTarmac) throw localError;
      if (!settings.localOmniRouteFallbackEnabled) {
        onRouteStatus?.({ route: 'local', reason });
        throw localError;
      }
      const fallbackModel = isTarmac ? 'openrouter/free' : settings.localOmniRouteFallbackModel.trim() || 'openrouter/free';
      if (!isFreeOpenRouterModel(fallbackModel)) {
        throw new Error('Local OmniRoute failed (' + reason + '). Backup is restricted to OpenRouter free models (openrouter/free or a model ending in :free); paid models are blocked.');
      }
      const fallbackKey = await getProviderApiKey('openrouter');
      if (!fallbackKey) {
        throw new Error('Local OmniRoute failed (' + reason + '). Free OpenRouter backup is enabled, but its API Key is not saved in Secure Storage.');
      }
      const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === 'openrouter');
      if (!fallbackPreset) throw new Error('OpenRouter free backup endpoint is unavailable.');
      onRouteStatus?.({ route: 'free-fallback', provider: 'OpenRouter', reason });
      try {
        await sendAgenticRequest('openrouter', normalizeProviderBaseUrl(fallbackPreset.baseUrl), fallbackModel, fallbackKey, onChunk);
      } catch (fallbackError) {
        const fallbackReason = fallbackError instanceof Error ? fallbackError.message : 'OpenRouter free fallback failed.';
        throw new Error('Local OmniRoute failed (' + reason + '). OpenRouter free fallback also failed: ' + fallbackReason);
      }
      return;
    }
  }

  onRouteStatus?.({
    route: 'worker',
    provider: selectedProvider ?? 'Server AI',
    ...(providerSetupFallbackReason ? { reason: providerSetupFallbackReason } : {}),
  });
  let primaryEmitted = false;
  try {
    await sendAgenticRequest(selectedProvider, selectedBaseUrl, selectedModel, selectedApiKey, (chunk) => {
      primaryEmitted = true;
      onChunk(chunk);
    });
  } catch (primaryError) {
    const fallbackId = settings.aiFallbackProvider ?? 'none';
    const fallbackModel = settings.aiFallbackModel?.trim() ?? '';
    const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === fallbackId);
    // Retry only before any final answer text is emitted; never splice two model answers.
    if (!selectedProvider || primaryEmitted || fallbackId === 'none' || fallbackId === selectedProvider || !fallbackPreset || !fallbackModel) {
      throw primaryError;
    }
    const fallbackKey = await getProviderApiKey(fallbackId);
    if (!fallbackKey) throw primaryError;
    const fallbackBaseUrl = normalizeProviderBaseUrl(fallbackPreset.baseUrl);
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
    body: JSON.stringify({ prompt, projectContext, requestedEngine: engine }),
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

export async function transcribeAudio(
  audioBase64: string,
  format: string,
  language = '',
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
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
export async function requestSpeech(text: string, language: string): Promise<Uint8Array> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 22_000);
  try {
    const response = await expoFetch(apiUrl('/assistant/speech'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg', Authorization: await ownerAuthorizationHeader() },
      body: JSON.stringify({ text, language }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Speech generation failed (HTTP ${response.status}).`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Speech service returned an empty audio file.');
    return bytes;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Speech generation timed out. Use the device speech engine and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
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
export async function searchWebResearch(query: string): Promise<WebResearchResult> {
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
export async function searchOmni(query: string, type: OmniSearchType = 'auto'): Promise<Record<string, unknown>> {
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
export async function getDiscordMessages(channelId: string): Promise<DiscordMessage[]> {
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
export async function getCalendarEvents(timeMin = new Date().toISOString()): Promise<CalendarEvent[]> {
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
export async function getSlackMessages(channelId: string): Promise<SlackMessage[]> {
  const cleanChannelId = channelId.trim();
  if (!/^[A-Z0-9]{6,32}$/.test(cleanChannelId)) throw new Error("A valid Slack channel ID is required.");
  const response = await expoFetch(
    apiUrl(`/integrations/slack/history?channel=${encodeURIComponent(cleanChannelId)}`),
    {
      method: "GET",
      headers: { Accept: "application/json", Authorization: await ownerAuthorizationHeader() },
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
export async function getHomeAssistantStates(): Promise<HomeAssistantState[]> {
  const response = await expoFetch(apiUrl("/integrations/home-assistant/states"), {
    method: "GET",
    headers: { Accept: "application/json", Authorization: await ownerAuthorizationHeader() },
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
