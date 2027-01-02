/**
 * Shared proactive-alert delivery for the in-app banner and the Jarvis Mode
 * screen.
 *
 * `GET /jarvis/alerts/pending` is destructive (reading stamps delivered_at),
 * so both surfaces share ONE single-flight fetch and ONE alert-id dedupe set.
 * Speech uses the shared `decideProactiveSpeech` gate plus real runtime busy
 * state (user speaking) and the explicit user recording/meeting flag. Alert
 * ids are marked processed even when speech is skipped so a busy/quiet moment
 * cannot cause the same alert to be spoken later or re-announced every poll.
 */
import { jarvisClient, type JarvisMode, type JarvisPendingAlert } from './jarvisMode';
import {
  applyPronunciationDictionary,
  decideProactiveSpeech,
  resolveJarvisVoiceLocale,
  summarizeAlertsForSpeech,
  type JarvisVoiceLanguagePreference,
  type PronunciationDictionary,
} from './jarvisVoicePhase3';
import { isSpeechActive, speak } from './voice';

export type JarvisAlertBusySource = 'chat' | 'jarvis-mode' | 'voice';

const speakingSources = new Set<JarvisAlertBusySource>();

/** Mark/unmark a runtime surface as actively listening/speaking for the user. */
export function setJarvisUserSpeaking(source: JarvisAlertBusySource, active: boolean): void {
  if (active) speakingSources.add(source);
  else speakingSources.delete(source);
}

export function isJarvisUserSpeaking(): boolean {
  return speakingSources.size > 0;
}

const MAX_TRACKED_ALERT_IDS = 300;
const processedAlertIds = new Set<string>();
const processedOrder: string[] = [];

function markAlertProcessed(alertId: string): void {
  if (processedAlertIds.has(alertId)) return;
  processedAlertIds.add(alertId);
  processedOrder.push(alertId);
  while (processedOrder.length > MAX_TRACKED_ALERT_IDS) {
    const oldest = processedOrder.shift();
    if (oldest) processedAlertIds.delete(oldest);
  }
}

export function hasProcessedJarvisAlert(alertId: string): boolean {
  return processedAlertIds.has(alertId);
}

/** Test-only reset for the module-level dedupe/runtime/single-flight state. */
export function resetJarvisAlertDeliveryState(): void {
  processedAlertIds.clear();
  processedOrder.length = 0;
  speakingSources.clear();
  pendingFetch = null;
  speechQueue.length = 0;
  speechQueueActive = false;
  queueBusyCheck = null;
  stopSpeechQueueTimer();
}

let pendingFetch: Promise<JarvisPendingAlert[]> | null = null;

/**
 * Single-flight pending-alert fetch shared by the banner and Jarvis Mode.
 * Concurrent polls therefore cannot race the read-to-deliver mutation.
 */
export function fetchPendingJarvisAlerts(
  listPending: () => Promise<JarvisPendingAlert[]> = () => jarvisClient.listPendingAlerts(),
): Promise<JarvisPendingAlert[]> {
  if (!pendingFetch) {
    pendingFetch = listPending().finally(() => {
      pendingFetch = null;
    });
  }
  return pendingFetch;
}

export interface JarvisAlertDeliverySettings {
  voiceOutputEnabled?: boolean;
  jarvisSpeakAlerts?: boolean;
  jarvisVoiceLanguage?: JarvisVoiceLanguagePreference;
  voiceLanguage?: string;
  voiceIdentifier?: string | null;
  /** Explicit user-controlled recording/meeting mode (no OS call detection). */
  jarvisRecordingMode?: boolean;
  pronunciationDictionary?: PronunciationDictionary;
}

export interface JarvisAlertRuntimeState {
  recordingOrMeeting?: boolean;
  userSpeaking?: boolean;
}

export type JarvisAlertSpeak = (
  text: string,
  locale: string,
  callbacks: Record<string, unknown>,
  voiceIdentifier?: string | null,
) => boolean;

export interface DeliverJarvisPendingAlertsInput {
  alerts: readonly JarvisPendingAlert[];
  mode: JarvisMode;
  settings: JarvisAlertDeliverySettings;
  runtime?: JarvisAlertRuntimeState;
  speak?: JarvisAlertSpeak;
  /** Real TTS-busy probe (defaults to voice.ts `isSpeechActive`). */
  isSpeechActive?: () => boolean;
}

/* ---------------------------------------------------------- speech queue */

const MAX_QUEUED_ALERT_SPEECH = 3;

interface QueuedAlertSpeech {
  text: string;
  locale: string;
  voiceIdentifier?: string | null;
  speakImpl: JarvisAlertSpeak;
}

const speechQueue: QueuedAlertSpeech[] = [];
let speechQueueActive = false;
let queueBusyCheck: (() => boolean) | null = null;
let speechQueueTimer: ReturnType<typeof setInterval> | null = null;

function stopSpeechQueueTimer(): void {
  if (speechQueueTimer !== null) {
    clearInterval(speechQueueTimer);
    speechQueueTimer = null;
  }
}

function startSpeechQueueTimer(): void {
  if (speechQueueTimer !== null) return;
  speechQueueTimer = setInterval(() => {
    pumpSpeechQueue();
  }, 750);
  // Never keep a Node/test process alive just for the drain timer.
  (speechQueueTimer as unknown as { unref?: () => void }).unref?.();
}

/**
 * Drain queued alert speech strictly in order and only while TTS is idle.
 * `speak()` itself stops any current utterance, so calling it directly
 * while an assistant reply is playing would interrupt that reply — the
 * queue (plus the busy probe) is what prevents that.
 */
export function pumpSpeechQueue(): void {
  if (speechQueueActive) return;
  if (speechQueue.length === 0) {
    stopSpeechQueueTimer();
    return;
  }
  // Re-check live user-speaking state at drain time: the user may have
  // started dictating/a voice session after the alert was queued.
  if (isJarvisUserSpeaking()) {
    startSpeechQueueTimer();
    return;
  }
  const busy = queueBusyCheck ?? (typeof isSpeechActive === 'function' ? isSpeechActive : () => false);
  if (busy()) {
    startSpeechQueueTimer();
    return;
  }
  const item = speechQueue.shift() as QueuedAlertSpeech;
  speechQueueActive = true;
  let settled = false;
  const next = () => {
    if (settled) return;
    settled = true;
    speechQueueActive = false;
    pumpSpeechQueue();
  };
  let started = false;
  try {
    started = item.speakImpl(
      item.text,
      item.locale,
      { onDone: next, onStopped: next, onError: next },
      item.voiceIdentifier ?? undefined,
    );
  } catch {
    started = false;
  }
  if (!started) next();
}

/** Number of alert summaries waiting behind current TTS (tests/diagnostics). */
export function getQueuedJarvisAlertSpeechCount(): number {
  return speechQueue.length;
}

/**
 * Drop all queued (not yet started) alert summaries. Called on barge-in /
 * bubble-listen so a pending alert can never speak over the new listening
 * session; the currently playing utterance is stopped by the caller via
 * the normal `stopSpeaking()` path.
 */
export function clearJarvisAlertSpeechQueue(): void {
  speechQueue.length = 0;
  if (!speechQueueActive) stopSpeechQueueTimer();
}

function enqueueAlertSpeech(item: QueuedAlertSpeech): void {
  if (speechQueue.length >= MAX_QUEUED_ALERT_SPEECH) {
    // Coalesce into the last queued summary instead of growing unbounded.
    const last = speechQueue[speechQueue.length - 1];
    last.text = `${last.text}. ${item.text}`.slice(0, 540);
    return;
  }
  speechQueue.push(item);
}

export interface DeliverJarvisPendingAlertsResult {
  processedIds: string[];
  spokenIds: string[];
  skippedReason:
    | null
    | 'none-fresh'
    | 'setting-off'
    | 'mode-off'
    | 'quiet'
    | 'busy'
    | 'voice-output-off'
    | 'empty';
  text: string | null;
  locale: string | null;
  /** True when the summary was queued behind busy TTS instead of spoken now. */
  queued: boolean;
}

/**
 * Process newly delivered alerts once: apply the speech gate, dedupe by alert
 * id, apply the pronunciation dictionary and resolved Jarvis TTS locale.
 * `settings.jarvisRecordingMode` and live `runtime.userSpeaking` state replace
 * the previous hardcoded `userSpeaking: false` proxy.
 */
export function deliverJarvisPendingAlerts(
  input: DeliverJarvisPendingAlertsInput,
): DeliverJarvisPendingAlertsResult {
  const fresh = input.alerts.filter((alert) => !processedAlertIds.has(alert.id));
  if (fresh.length === 0) {
    return { processedIds: [], spokenIds: [], skippedReason: 'none-fresh', text: null, locale: null, queued: false };
  }
  for (const alert of fresh) markAlertProcessed(alert.id);
  const processedIds = fresh.map((alert) => alert.id);

  const runtime = input.runtime ?? {};
  const recordingOrMeeting =
    input.settings.jarvisRecordingMode === true || runtime.recordingOrMeeting === true;
  const userSpeaking = runtime.userSpeaking ?? isJarvisUserSpeaking();
  const decision = decideProactiveSpeech({
    mode: input.mode,
    speakAlertsEnabled: input.settings.jarvisSpeakAlerts === true,
    recordingOrMeeting,
    userSpeaking,
  });
  if (!decision.speak) {
    const reason = decision.reason === 'setting-off'
      ? 'setting-off'
      : decision.reason === 'quiet'
        ? 'quiet'
        : decision.reason === 'mode-off'
          ? 'mode-off'
          : 'busy';
    return { processedIds, spokenIds: [], skippedReason: reason, text: null, locale: null, queued: false };
  }
  if (input.settings.voiceOutputEnabled !== true) {
    return { processedIds, spokenIds: [], skippedReason: 'voice-output-off', text: null, locale: null, queued: false };
  }
  const summary = summarizeAlertsForSpeech(fresh);
  const text = applyPronunciationDictionary(
    summary,
    input.settings.pronunciationDictionary ?? {},
  ).trim();
  if (!text) {
    return { processedIds, spokenIds: [], skippedReason: 'empty', text: null, locale: null, queued: false };
  }
  const locale = resolveJarvisVoiceLocale(
    input.settings.jarvisVoiceLanguage,
    input.settings.voiceLanguage ?? 'bn-BD',
  ).ttsLocale;
  const speakImpl = input.speak ?? (speak as unknown as JarvisAlertSpeak);
  const busyCheck = input.isSpeechActive ?? (typeof isSpeechActive === 'function' ? isSpeechActive : () => false);
  queueBusyCheck = busyCheck;
  // Never interrupt a playing assistant reply: when TTS is busy (or our own
  // alert speech is already running/queued) the summary waits in the queue
  // and is spoken by pumpSpeechQueue once playback settles.
  const queued = busyCheck() || speechQueueActive || speechQueue.length > 0;
  enqueueAlertSpeech({
    text,
    locale,
    voiceIdentifier: input.settings.voiceIdentifier ?? undefined,
    speakImpl,
  });
  pumpSpeechQueue();
  return {
    processedIds,
    spokenIds: queued ? [] : processedIds,
    skippedReason: null,
    text,
    locale,
    queued,
  };
}
