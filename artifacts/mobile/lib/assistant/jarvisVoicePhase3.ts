/**
 * Jarvis Phase 3 — voice-first helpers (pure, unit-testable, no React Native).
 *
 * Covers: barge-in gating, Jarvis voice-language preference (auto/bn/en/hi),
 * proactive-alert speech gating, bubble deep link `action=listen`, the
 * foreground listening loop decision, a tiny pronunciation dictionary, and
 * the single transcript-submission flow shared by voice + typed chat in
 * both the main chat and Developer mode chat.
 *
 * Provider honesty: `hi` maps to `hi-IN`. On-device Android STT only uses
 * the native recognizer for bn/en (see `shouldUseNativeAndroidDictation`
 * in voice.ts); other locales use the recorded-audio server transcription
 * path, which auto-detects language. TTS voice availability for Hindi
 * depends on the device/provider voices installed — never guaranteed.
 */
import {
  jarvisAlertText,
  jarvisFallsBackToChat,
  type JarvisAlertKind,
  type JarvisAnswer,
  type JarvisMode,
  type JarvisPendingAlert,
} from './jarvisMode';

/* ------------------------------------------------------------ barge-in */

export const BARGE_IN_MIN_CONFIDENCE = 0.6;
export const BARGE_IN_COOLDOWN_MS = 1500;
export const SPEECH_ONSET_MIN_ENERGY_DB = -50;
export const SPEECH_ONSET_RECENT_ACTIVITY_MS = 1500;

export interface SpeechOnsetInput {
  /** Native detector's measured onset flag (from mic energy/voice-band gates). */
  wakeEventOnset?: boolean | null;
  /** Native measured energy (dB) for this detection. */
  wakeEnergyDb?: number | null;
  /** JS VAD confirmed speech during the active capture. */
  speechDetected?: boolean;
  /** Timestamp of the last JS-confirmed voice activity frame. */
  lastVoiceActivityAtMs?: number | null;
  /** Whether the current recorder meter sample is above the VAD threshold. */
  meteringActive?: boolean;
  nowMs: number;
}

/**
 * Real speech onset from actual mic/pipeline state (native energy gate, JS
 * VAD window, recorder metering) — never a hardcoded `true`. Without any
 * measured signal, barge-in must stay suppressed by `decideBargeIn`.
 */
export function hasRealSpeechOnset(input: SpeechOnsetInput): boolean {
  if (input.speechDetected === true) return true;
  if (input.meteringActive === true) return true;
  if (
    typeof input.lastVoiceActivityAtMs === 'number' &&
    Number.isFinite(input.lastVoiceActivityAtMs) &&
    input.lastVoiceActivityAtMs > 0 &&
    input.nowMs - input.lastVoiceActivityAtMs <= SPEECH_ONSET_RECENT_ACTIVITY_MS
  ) {
    return true;
  }
  if (input.wakeEventOnset === true) return true;
  if (
    typeof input.wakeEnergyDb === 'number' &&
    Number.isFinite(input.wakeEnergyDb) &&
    input.wakeEnergyDb >= SPEECH_ONSET_MIN_ENERGY_DB
  ) {
    return true;
  }
  return false;
}

export interface BargeInInput {
  /** User setting; undefined means the Phase 3 default (ON). */
  bargeInEnabled?: boolean;
  /** TTS is currently playing. */
  playbackActive: boolean;
  /** A recording/meeting capture is in progress — never interrupt it. */
  recordingOrMeeting?: boolean;
  /** Mic speech energy was detected before the wake score (echo guard). */
  speechOnset?: boolean;
  /** Wake-word confidence 0..1, when the recognizer supplies one. */
  confidence?: number | null;
  nowMs: number;
  /** Timestamp (ms) of the last accepted barge-in, for the cooldown. */
  lastBargeInMs?: number | null;
}

export type BargeInDecision =
  | { action: 'stop-and-listen'; reason: 'wake-during-playback' }
  | { action: 'suppress'; reason: 'disabled' | 'not-playing' | 'recording' | 'no-speech-onset' | 'low-confidence' | 'cooldown' };

/**
 * Decide whether a wake detection that arrived during TTS playback may
 * interrupt playback and start listening. Echo/self-trigger guards, in
 * order: setting on → playback actually active → not recording/meeting →
 * real mic speech onset → confidence threshold → cooldown since the last
 * barge-in. The caller stops TTS (`stopSpeaking`) only on `stop-and-listen`.
 */
export function decideBargeIn(input: BargeInInput): BargeInDecision {
  if (input.bargeInEnabled === false) return { action: 'suppress', reason: 'disabled' };
  if (!input.playbackActive) return { action: 'suppress', reason: 'not-playing' };
  if (input.recordingOrMeeting) return { action: 'suppress', reason: 'recording' };
  if (!input.speechOnset) return { action: 'suppress', reason: 'no-speech-onset' };
  if (
    typeof input.confidence === 'number' &&
    Number.isFinite(input.confidence) &&
    input.confidence < BARGE_IN_MIN_CONFIDENCE
  ) {
    return { action: 'suppress', reason: 'low-confidence' };
  }
  if (
    typeof input.lastBargeInMs === 'number' &&
    Number.isFinite(input.lastBargeInMs) &&
    input.nowMs - input.lastBargeInMs < BARGE_IN_COOLDOWN_MS
  ) {
    return { action: 'suppress', reason: 'cooldown' };
  }
  return { action: 'stop-and-listen', reason: 'wake-during-playback' };
}

/* ------------------------------------------------- voice language pref */

export type JarvisVoiceLanguagePreference = 'auto' | 'bn' | 'en' | 'hi';
export const JARVIS_VOICE_LANGUAGE_PREFERENCES: readonly JarvisVoiceLanguagePreference[] = ['auto', 'bn', 'en', 'hi'];

export function parseJarvisVoiceLanguagePreference(value: unknown): JarvisVoiceLanguagePreference {
  return typeof value === 'string' && (JARVIS_VOICE_LANGUAGE_PREFERENCES as readonly string[]).includes(value)
    ? (value as JarvisVoiceLanguagePreference)
    : 'auto';
}

export interface JarvisVoiceLocale {
  /** Locale handed to the speech recognizer. */
  sttLocale: string;
  /** Locale handed to TTS voice selection. */
  ttsLocale: string;
  languageGroup: string;
  /** True when Hindi was requested but this device/provider path is limited. */
  hindiLimited: boolean;
}

/**
 * Resolve the Jarvis voice-language preference onto concrete locales.
 * `auto` preserves the existing app `voiceLanguage` exactly (Bangla/
 * English behaviour unchanged). `hi` is honest-limited: STT falls back to
 * the server transcription path and a Hindi TTS voice may not be installed.
 */
export function resolveJarvisVoiceLocale(
  preference: JarvisVoiceLanguagePreference | undefined,
  fallbackLocale: string,
): JarvisVoiceLocale {
  const fallback = fallbackLocale.trim() || 'bn-BD';
  const pref = parseJarvisVoiceLanguagePreference(preference);
  if (pref === 'auto') {
    return {
      sttLocale: fallback,
      ttsLocale: fallback,
      languageGroup: fallback.toLowerCase().split(/[-_]/)[0],
      hindiLimited: false,
    };
  }
  const locale = pref === 'bn' ? 'bn-BD' : pref === 'en' ? 'en-US' : 'hi-IN';
  return { sttLocale: locale, ttsLocale: locale, languageGroup: pref, hindiLimited: pref === 'hi' };
}

/**
 * System-prompt fragment so code-switched speech (Bangla-English,
 * Hinglish) is answered in the user's own language while technical
 * terms (names, code, units) stay intact.
 */
export const JARVIS_CODE_SWITCH_INSTRUCTION =
  'Reply in the same language the user spoke (Bangla-English code-switch and Hinglish included). ' +
  'Keep technical terms, names, code and numbers exactly as the user said them.';

/* ---------------------------------------------- pronunciation dictionary */

/** Owner-editable pronunciation map: spoken/typed word → preferred written form for TTS display dictation. */
export type PronunciationDictionary = Record<string, string>;

export const PRONUNCIATION_DICTIONARY_MAX_ENTRIES = 100;
export const PRONUNCIATION_DICTIONARY_MAX_CHARS = 120;

export function applyPronunciationDictionary(text: string, dictionary: PronunciationDictionary): string {
  let result = text;
  for (const [from, to] of Object.entries(dictionary)) {
    const key = from.trim();
    if (!key || !to.trim()) continue;
    result = result.split(key).join(to.trim());
  }
  return result;
}

export type PronunciationDictionaryParseResult =
  | { ok: true; dictionary: PronunciationDictionary }
  | { ok: false; error: string };

/**
 * Parse the Settings text box's minimal JSON map (`{"Badboy":"ব্যাডবয়"}`).
 * Only string → string entries survive; blanks are skipped and values are
 * bounded so a pasted document cannot bloat persisted settings.
 */
export function parsePronunciationDictionaryJson(raw: string): PronunciationDictionaryParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, dictionary: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'উচ্চারণ অভিধান বৈধ JSON হতে হবে, যেমন {"Badboy":"ব্যাডবয়"}।' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'উচ্চারণ অভিধান একটি JSON object ({ "শব্দ": "উচ্চারণ" }) হতে হবে।' };
  }
  const dictionary: PronunciationDictionary = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(parsed as Record<string, unknown>)) {
    if (count >= PRONUNCIATION_DICTIONARY_MAX_ENTRIES) break;
    if (typeof rawValue !== 'string') {
      return { ok: false, error: 'প্রতিটি উচ্চারণ মান অবশ্যই string হতে হবে।' };
    }
    const key = rawKey.trim().slice(0, PRONUNCIATION_DICTIONARY_MAX_CHARS);
    const value = rawValue.trim().slice(0, PRONUNCIATION_DICTIONARY_MAX_CHARS);
    if (!key || !value) continue;
    dictionary[key] = value;
    count += 1;
  }
  return { ok: true, dictionary };
}

/* ------------------------------------------------- proactive speech gate */

export interface ProactiveSpeechInput {
  mode: JarvisMode;
  speakAlertsEnabled?: boolean;
  /** User/manual recording or a meeting capture is active. */
  recordingOrMeeting?: boolean;
  /** The user is currently speaking (live transcript/send in flight). */
  userSpeaking?: boolean;
}

export type ProactiveSpeechDecision =
  | { speak: true; reason: 'ambient-alert' }
  | { speak: false; reason: 'setting-off' | 'mode-off' | 'quiet' | 'busy' };

/**
 * Speak a delivered alert only in `ambient` mode (original Phase 3 spec)
 * with the setting on, and never over the user's own speech or a
 * recording/meeting. Off and quiet modes never speak, and neither do the
 * listening/working/alert modes.
 */
export function decideProactiveSpeech(input: ProactiveSpeechInput): ProactiveSpeechDecision {
  if (!input.speakAlertsEnabled) return { speak: false, reason: 'setting-off' };
  if (input.mode === 'off') return { speak: false, reason: 'mode-off' };
  if (input.mode === 'quiet') return { speak: false, reason: 'quiet' };
  if (input.mode !== 'ambient') return { speak: false, reason: 'mode-off' };
  if (input.recordingOrMeeting || input.userSpeaking) return { speak: false, reason: 'busy' };
  return { speak: true, reason: 'ambient-alert' };
}

export const MAX_SPOKEN_ALERT_CHARS = 180;

/** One short spoken summary line for a delivered alert (title first, hard-capped). */
export function summarizeAlertForSpeech(alert: JarvisPendingAlert, maxChars = MAX_SPOKEN_ALERT_CHARS): string {
  const text = jarvisAlertText(alert).replace(/\s+/g, ' ').trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export function summarizeAlertsForSpeech(alerts: readonly JarvisPendingAlert[]): string {
  return alerts.map((alert) => summarizeAlertForSpeech(alert)).filter(Boolean).join('. ');
}

/* ------------------------------------------- foreground listening loop */

/**
 * The hands-free wake+listen loop may stay active only while Jarvis mode
 * is `listening` and the foreground-listening setting is on. Background
 * behaviour remains bounded by Android (see honest limitations): this
 * never claims lock-screen/background capture beyond the native wake
 * foreground service that already exists.
 */
export function shouldKeepForegroundListeningLoop(input: {
  foregroundListeningEnabled?: boolean;
  mode: JarvisMode;
}): boolean {
  return input.foregroundListeningEnabled === true && input.mode === 'listening';
}

/* ------------------------------------------------ bubble deep link */

export type JarvisBubbleAction = 'listen' | null;

/** Parse `badboyai://jarvis?action=listen` (the bubble mic button's deep link). */
export function parseJarvisBubbleAction(url: string): JarvisBubbleAction {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'badboyai:' || parsed.host !== 'jarvis') return null;
    return parsed.searchParams.get('action') === 'listen' ? 'listen' : null;
  } catch {
    return null;
  }
}

/** Build the bubble mic deep link (mirrors FloatingAssistantService's Uri.Builder). */
export function jarvisListenDeepLink(): string {
  return 'badboyai://jarvis?action=listen';
}

/* ------------------------------------- unified voice/text submission */

/** The Phase 1 router's `no_route` outcome means: ordinary chat pipeline. */
export { jarvisFallsBackToChat };

export interface UnifiedSubmitDeps {
  /** Phase 1 answer router (jarvisClient.ask). */
  askJarvis: (text: string) => Promise<JarvisAnswer>;
  /** The screen's own typed-chat send (main chat sendMessage / Developer chat send). */
  sendChat: (text: string) => Promise<boolean>;
}

export type UnifiedSubmitResult =
  | { via: 'jarvis-router'; answer: JarvisAnswer }
  | { via: 'chat'; sent: boolean }
  | { via: 'rejected'; reason: 'empty' };

/**
 * One submission flow for voice transcripts AND typed text, identical in
 * the main chat and Developer mode chat: the Jarvis router gets first
 * chance; `no_route` (or a router failure) falls through to the screen's
 * normal chat send — the exact pipeline a typed message uses. Voice
 * therefore reaches Phase 1 skills automatically, with no
 * Developer-only gate.
 */
export async function submitVoiceTranscriptUnified(
  rawText: string,
  deps: UnifiedSubmitDeps,
): Promise<UnifiedSubmitResult> {
  const text = rawText.trim();
  if (!text) return { via: 'rejected', reason: 'empty' };
  try {
    const answer = await deps.askJarvis(text);
    if (!jarvisFallsBackToChat(answer.status)) return { via: 'jarvis-router', answer };
  } catch {
    // Router unavailable: a voice turn must still reach ordinary chat.
  }
  const sent = await deps.sendChat(text);
  return { via: 'chat', sent };
}

/* ------------------------------------------- notification-tap context */

/**
 * Phase 2 leftover: a notification tap navigates to jarvis-mode with
 * `?alertId=…` (JarvisNotificationTapHandler). Resolve that id against the
 * delivered + scheduled alerts already fetched by the screen so the tapped
 * alert can be highlighted/opened in context. Pure — no fetch, no mutation.
 */
export function findFocusedJarvisAlert(
  alerts: readonly JarvisPendingAlert[],
  scheduledAlerts: readonly JarvisPendingAlert[],
  alertId: string | null | undefined,
): JarvisPendingAlert | null {
  if (!alertId) return null;
  return alerts.find((alert) => alert.id === alertId)
    ?? scheduledAlerts.find((alert) => alert.id === alertId)
    ?? null;
}

/** Parse the `alertId` deep-link param (string or string[] from expo-router). */
export function parseAlertIdParam(value: string | string[] | null | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/* ------------------------------------------------------- alert kinds */

export type { JarvisAlertKind, JarvisMode, JarvisPendingAlert };
