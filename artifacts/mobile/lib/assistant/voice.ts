// Voice helpers with dual support for Native Mobile (Android / iOS) via
// Expo Speech Recognition & Expo Speech, and Web Speech API fallback for browsers.
//
// Speech-to-text (dictation) streams audio to device / vendor speech recognition,
// so callers must gate it behind the user's voice-processing consent.
// Text-to-speech runs through native TTS engine on mobile or browser local voices on web.

import { sanitizeSpeechText } from './speechText';
import { setWakeWordPlaybackActive } from './wakeWord';

export function shouldRestartContinuousRecognition(continuous: boolean, finished: boolean, cancelRequested: boolean): boolean {
  return continuous && !finished && !cancelRequested;
}

/** Invoke a native recognizer start without allowing synchronous throws to escape a Promise chain. */
export function invokeSpeechRecognitionStart(start: () => Promise<void> | void): Promise<void> {
  return Promise.resolve().then(start);
}

export interface AndroidSpeechLanguageSwitchOptions {
  androidRecognitionServicePackage: 'com.google.android.as';
  androidIntentOptions: {
    EXTRA_ENABLE_LANGUAGE_DETECTION: true;
    EXTRA_ENABLE_LANGUAGE_SWITCH: 'balanced';
    EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES: string[];
    EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES: string[];
  };
}

/** Parse the Android API level from React Native's Platform.Version. */
export function getAndroidApiLevel(platformVersion: unknown): number | null {
  const value = typeof platformVersion === 'number'
    ? platformVersion
    : Number.parseInt(String(platformVersion ?? ''), 10);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
}

/**
 * Normalize a locale to the BCP-47 style Android speech providers expect.
 * Persisted settings may contain legacy underscores (bn_BD); passing those
 * directly to `SpeechRecognizer.startListening()` makes an otherwise valid
 * language look unsupported.
 */
export function normalizeSpeechLocale(locale: string): string {
  const trimmed = locale.trim().replace(/_/g, '-');
  if (!trimmed) return '';
  const [language, ...subtags] = trimmed.split('-');
  if (!/^[a-z]{2,3}$/i.test(language)) return trimmed;
  const normalized: string[] = [language.toLowerCase()];
  for (const subtag of subtags) {
    if (!subtag) continue;
    if (/^[a-z]$/i.test(subtag)) normalized.push(subtag.toUpperCase());
    else if (/^[a-z]{4}$/i.test(subtag)) normalized.push(subtag[0].toUpperCase() + subtag.slice(1).toLowerCase());
    else if (/^[a-z]{2}$/i.test(subtag)) normalized.push(subtag.toUpperCase());
    else normalized.push(subtag);
  }
  return normalized.join('-');
}

/** Match an exact locale, then a same-script variant, then any same-language variant. */
export function findCompatibleSpeechLocale(
  requested: string,
  available: readonly string[],
): string | null {
  const target = normalizeSpeechLocale(requested);
  if (!target) return null;
  const normalized = available
    .filter((locale): locale is string => typeof locale === 'string' && locale.trim().length > 0)
    .map(normalizeSpeechLocale);
  const exact = normalized.find((locale) => locale.toLowerCase() === target.toLowerCase());
  if (exact) return exact;

  const targetParts = target.split('-');
  const targetBase = targetParts[0].toLowerCase();
  const targetScript = targetParts
    .slice(1)
    .find((part) => /^[a-z]{4}$/i.test(part))
    ?.toLowerCase();
  const sameScript = targetScript
    ? normalized.find((locale) => {
        const parts = locale.split('-');
        return parts[0].toLowerCase() === targetBase &&
          parts.slice(1).some((part) => part.toLowerCase() === targetScript);
      })
    : undefined;
  if (sameScript) return sameScript;
  return normalized.find((locale) => locale.split('-')[0].toLowerCase() === targetBase) ?? null;
}

/**
 * Enable Android's native language switching for every installed Google
 * on-device language (API 34+), not only Bangla/English. The selected language
 * must have an installed model; callers keep the selected language otherwise.
 */
export function getAndroidSpeechLanguageSwitchOptions(
  platformOS: string,
  platformVersion: unknown,
  selectedLanguage: string,
  installedLocales: readonly string[],
): AndroidSpeechLanguageSwitchOptions | null {
  const apiLevel = getAndroidApiLevel(platformVersion);
  if (platformOS !== 'android' || apiLevel === null || apiLevel < 34) return null;

  const locales = [...new Set(installedLocales
    .filter((locale): locale is string => typeof locale === 'string' && locale.trim().length > 0)
    .map(normalizeSpeechLocale)
    .filter(Boolean))];
  if (locales.length < 2) return null;
  if (!findCompatibleSpeechLocale(selectedLanguage, locales)) return null;

  return {
    androidRecognitionServicePackage: 'com.google.android.as',
    androidIntentOptions: {
      EXTRA_ENABLE_LANGUAGE_DETECTION: true,
      EXTRA_ENABLE_LANGUAGE_SWITCH: 'balanced',
      EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES: locales,
      EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES: locales,
    },
  };
}

const ANDROID_SPEECH_SERVICE_PREFERENCE = [
  'com.google.android.as',
  'com.google.android.googlequicksearchbox',
  'com.google.android.tts',
  'com.samsung.android.bixby.agent',
] as const;

/**
 * Ordered Android speech services to try. The system default is always first,
 * so a partial package/visibility list can never stop recognition.
 */
export function getAndroidSpeechRecognitionServiceCandidates(
  availablePackages: readonly string[],
): Array<string | undefined> {
  const available = [...new Set(availablePackages
    .filter((pkg): pkg is string => typeof pkg === 'string' && pkg.trim().length > 0)
    .map((pkg) => pkg.trim()))];
  const candidates: Array<string | undefined> = [undefined];
  for (const pkg of ANDROID_SPEECH_SERVICE_PREFERENCE) {
    if (available.includes(pkg)) candidates.push(pkg);
  }
  for (const pkg of available) candidates.push(pkg);
  return [...new Set(candidates)];
}

/**
 * Android's native recognizer remains the primary path for Bangla/English.
 * Every other selected locale uses the recorded-audio server transcription
 * path, which auto-detects the spoken language on all Android versions.
 */
export function shouldUseNativeAndroidDictation(
  platformOS: string,
  language: string,
  dictationAvailable: boolean,
): boolean {
  if (platformOS !== 'android' || !dictationAvailable) return false;
  const base = getVoiceLanguageGroup(language);
  return base === 'bn' || base === 'en';
}

/**
 * Watchdog error used when the microphone opened but the recognizer produced
 * no speech. Silence is not a locale/provider failure and must never trigger
 * the recorded-audio fallback (which would reopen the microphone).
 */
export const NATIVE_SILENCE_TIMEOUT_ERROR = 'no-speech';

/**
 * Terminal native-recognition errors that mean the Android speech service
 * cannot serve the selected locale/provider. These are safe to recover from by
 * recording the turn and letting the server detect the spoken language, so the
 * user never has to see `language-not-supported` as the final outcome.
 *
 * Generic transport/microphone codes (`client`, `speech_error`, `network`,
 * `no-speech`) are deliberately excluded: they say nothing about locale/service
 * support, and reopening the recorder for them replaced the normal no-speech
 * message with another microphone session. `start_failed` stays because it is
 * emitted only when a recognizer cannot start at all (after permission), which
 * is exactly the case this recorded fallback exists for.
 */
export function shouldFallbackToRecordedDictation(errorType?: string): boolean {
  if (!errorType) return false;
  return [
    'language-not-supported',
    'service-not-allowed',
    'start_failed',
    'recognition-service-not-available',
    'service-not-available',
  ].includes(errorType);
}

export interface AndroidSpeechServiceSupport {
  /** Package used to start this service; undefined means the system default. */
  packageName?: string;
  /** Locales reported by the provider; null when support could not be queried. */
  supportedLocales: readonly string[] | null;
  /** Downloaded/offline locales reported by Google's on-device service. */
  installedLocales: readonly string[] | null;
}

export interface AndroidSpeechRecognitionPlan {
  language: string;
  servicePackage?: string;
  languageSwitchOptions: AndroidSpeechLanguageSwitchOptions | null;
}

/**
 * Rank provider/locale combinations without ever rejecting the selected
 * language. Some providers omit online locales from `getSupportedLocales()`,
 * so the default service is still attempted even when the list looks empty.
 */
export function buildAndroidSpeechRecognitionPlans(input: {
  platformOS: string;
  platformVersion: unknown;
  selectedLanguage: string;
  services: readonly AndroidSpeechServiceSupport[];
}): AndroidSpeechRecognitionPlan[] {
  const requested = normalizeSpeechLocale(input.selectedLanguage) || 'bn-BD';
  if (input.platformOS !== 'android') {
    return [{ language: requested, languageSwitchOptions: null }];
  }

  const apiLevel = getAndroidApiLevel(input.platformVersion);
  const plans: AndroidSpeechRecognitionPlan[] = [];

  if (apiLevel !== null && apiLevel >= 34) {
    const googleService = input.services.find((service) => service.packageName === 'com.google.android.as');
    const installed = googleService?.installedLocales ?? [];
    const switchOptions = getAndroidSpeechLanguageSwitchOptions('android', apiLevel, requested, installed);
    if (switchOptions) {
      plans.push({
        language: findCompatibleSpeechLocale(requested, installed) ?? requested,
        servicePackage: 'com.google.android.as',
        languageSwitchOptions: switchOptions,
      });
    }
  }

  const ranked = input.services.map((service, index) => {
    const known = service.supportedLocales !== null;
    const compatible = known
      ? findCompatibleSpeechLocale(requested, service.supportedLocales ?? [])
      : null;
    // Keep the system default first, as before. Provider lists are hints and
    // the default online service often supports more locales than it reports.
    const rank = service.packageName === undefined
      ? 0
      : compatible
        ? 1
        : !known
          ? 2
          : 3;
    return { service, index, compatible, rank };
  }).sort((a, b) => a.rank - b.rank || a.index - b.index);

  for (const { service, compatible } of ranked) {
    plans.push({
      language: compatible ?? requested,
      ...(service.packageName ? { servicePackage: service.packageName } : {}),
      languageSwitchOptions: null,
    });
  }

  if (plans.length === 0) {
    plans.push({ language: requested, languageSwitchOptions: null });
  }

  const seen = new Set<string>();
  return plans.filter((plan) => {
    const key = `${plan.servicePackage ?? 'default'}|${plan.language.toLowerCase()}|${plan.languageSwitchOptions ? 'switch' : 'single'}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getPlatformVersion(): unknown {
  try {
    return require('react-native')?.Platform?.Version;
  } catch {
    return undefined;
  }
}

export function supportsNativeContinuousRecognition(
  platformOS = getPlatformOS(),
  platformVersion?: unknown,
): boolean {
  if (platformOS !== 'android') return true;
  try {
    // Android's continuous SpeechRecognizer mode is supported from API 33.
    // Older Android versions use the serialized end -> restart fallback.
    const version = platformVersion ?? require('react-native')?.Platform?.Version;
    const apiLevel = typeof version === 'number' ? version : Number.parseInt(String(version), 10);
    return Number.isFinite(apiLevel) && apiLevel >= 33;
  } catch {
    return false;
  }
}

function getPlatformOS(): string {
  try {
    const rn = require('react-native');
    if (rn?.Platform?.OS) {
      return rn.Platform.OS;
    }
  } catch {
    // Pure web or Node test runner
  }
  if (typeof window !== 'undefined') return 'web';
  return 'node';
}

function getSpeechModule() {
  try {
    return require('expo-speech');
  } catch {
    return null;
  }
}

function getSpeechRecognitionModule() {
  try {
    const mod = require('expo-speech-recognition');
    return mod?.ExpoSpeechRecognitionModule ?? null;
  } catch {
    return null;
  }
}

/** Common speech-recognition/TTS locales. Actual availability depends on Android's installed speech provider. */
export const VOICE_LANGUAGES = [
  { code: 'bn-BD', label: 'বাংলা (বাংলাদেশ)' },
  { code: 'bn-IN', label: 'বাংলা (ভারত)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-AU', label: 'English (Australia)' },
  { code: 'en-CA', label: 'English (Canada)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'es-MX', label: 'Español (México)' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'fr-CA', label: 'Français (Canada)' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Português (Portugal)' },
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'ur-PK', label: 'اردو' },
  { code: 'ar-SA', label: 'العربية' },
  { code: 'zh-CN', label: '中文 (简体)' },
  { code: 'zh-TW', label: '中文 (繁體)' },
  { code: 'yue-Hant-HK', label: '粵語' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'ko-KR', label: '한국어' },
  { code: 'ru-RU', label: 'Русский' },
  { code: 'uk-UA', label: 'Українська' },
  { code: 'tr-TR', label: 'Türkçe' },
  { code: 'nl-NL', label: 'Nederlands' },
  { code: 'sv-SE', label: 'Svenska' },
  { code: 'no-NO', label: 'Norsk' },
  { code: 'da-DK', label: 'Dansk' },
  { code: 'fi-FI', label: 'Suomi' },
  { code: 'pl-PL', label: 'Polski' },
  { code: 'cs-CZ', label: 'Čeština' },
  { code: 'sk-SK', label: 'Slovenčina' },
  { code: 'hu-HU', label: 'Magyar' },
  { code: 'ro-RO', label: 'Română' },
  { code: 'bg-BG', label: 'Български' },
  { code: 'el-GR', label: 'Ελληνικά' },
  { code: 'he-IL', label: 'עברית' },
  { code: 'fa-IR', label: 'فارسی' },
  { code: 'id-ID', label: 'Bahasa Indonesia' },
  { code: 'ms-MY', label: 'Bahasa Melayu' },
  { code: 'th-TH', label: 'ไทย' },
  { code: 'vi-VN', label: 'Tiếng Việt' },
  { code: 'fil-PH', label: 'Filipino' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'gu-IN', label: 'ગુજરાતી' },
  { code: 'pa-IN', label: 'ਪੰਜਾਬੀ' },
  { code: 'sw-KE', label: 'Kiswahili' },
  { code: 'af-ZA', label: 'Afrikaans' },
  { code: 'ca-ES', label: 'Català' },
  { code: 'eu-ES', label: 'Euskara' },
  { code: 'hr-HR', label: 'Hrvatski' },
  { code: 'sr-RS', label: 'Српски' },
  { code: 'sl-SI', label: 'Slovenščina' },
  { code: 'et-EE', label: 'Eesti' },
  { code: 'lv-LV', label: 'Latviešu' },
  { code: 'lt-LT', label: 'Lietuvių' },
  { code: 'is-IS', label: 'Íslenska' },
  { code: 'ga-IE', label: 'Gaeilge' },
  { code: 'bn', label: 'বাংলা (সাধারণ)' },
  { code: 'en', label: 'English (general)' },
  { code: 'es-AR', label: 'Español (Argentina)' },
  { code: 'es-CO', label: 'Español (Colombia)' },
  { code: 'es-US', label: 'Español (Estados Unidos)' },
  { code: 'fr-BE', label: 'Français (Belgique)' },
  { code: 'fr-CH', label: 'Français (Suisse)' },
  { code: 'de-AT', label: 'Deutsch (Österreich)' },
  { code: 'de-CH', label: 'Deutsch (Schweiz)' },
  { code: 'it-CH', label: 'Italiano (Svizzera)' },
  { code: 'pt-AO', label: 'Português (Angola)' },
  { code: 'pt-MZ', label: 'Português (Moçambique)' },
  { code: 'hi', label: 'हिन्दी (सामान्य)' },
  { code: 'ur-IN', label: 'اردو (بھارت)' },
  { code: 'ar-EG', label: 'العربية (مصر)' },
  { code: 'ar-AE', label: 'العربية (الإمارات)' },
  { code: 'ar-MA', label: 'العربية (المغرب)' },
  { code: 'zh-HK', label: '中文 (香港)' },
  { code: 'zh-SG', label: '中文 (新加坡)' },
  { code: 'ja', label: '日本語 (一般)' },
  { code: 'ko', label: '한국어 (일반)' },
  { code: 'ru', label: 'Русский (общий)' },
  { code: 'tr', label: 'Türkçe (genel)' },
  { code: 'id', label: 'Bahasa Indonesia (umum)' },
  { code: 'ms', label: 'Bahasa Melayu (umum)' },
  { code: 'ta', label: 'தமிழ் (பொது)' },
  { code: 'te', label: 'తెలుగు (సాధారణ)' },
  { code: 'mr', label: 'मराठी (सामान्य)' },
  { code: 'gu', label: 'ગુજરાતી (સામાન્ય)' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ (ਆਮ)' },
  { code: 'ne-NP', label: 'नेपाली' },
  { code: 'si-LK', label: 'සිංහල' },
  { code: 'km-KH', label: 'ភាសាខ្មែរ' },
  { code: 'lo-LA', label: 'ລາວ' },
  { code: 'my-MM', label: 'မြန်မာ' },
  { code: 'am-ET', label: 'አማርኛ' },
  { code: 'ha-NG', label: 'Hausa' },
  { code: 'yo-NG', label: 'Yorùbá' },
  { code: 'ig-NG', label: 'Igbo' },
  { code: 'zu-ZA', label: 'isiZulu' },
  { code: 'xh-ZA', label: 'isiXhosa' },
] as const;

export function getVoiceLanguageLabel(code: string): string {
  return VOICE_LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

export function getNextVoiceLanguage(code: string): string {
  const index = VOICE_LANGUAGES.findIndex((language) => language.code === code);
  return VOICE_LANGUAGES[(index + 1) % VOICE_LANGUAGES.length].code;
}

/** Quick header toggle between Bangladeshi Bangla and English without cycling 80+ locales. */
export function toggleQuickVoiceLanguage(code: string): string {
  return getVoiceLanguageGroup(code) === 'bn' ? 'en-US' : 'bn-BD';
}

/** Treat regional variants as one language so a chosen TTS voice survives locale changes. */
export function getVoiceLanguageGroup(code: string): string {
  return code.toLowerCase().split(/[-_]/)[0];
}

export function rememberVoiceForLanguage(
  preferences: Record<string, string>,
  language: string,
  identifier: string | null,
): Record<string, string> {
  const next = { ...preferences };
  const key = getVoiceLanguageGroup(language);
  if (identifier) next[key] = identifier;
  else delete next[key];
  return next;
}

export function selectVoiceForLanguage(
  preferences: Record<string, string>,
  currentLanguage: string,
  currentIdentifier: string | null,
  nextLanguage: string,
): { preferences: Record<string, string>; voiceIdentifier: string | null } {
  const next = currentIdentifier
    ? rememberVoiceForLanguage(preferences, currentLanguage, currentIdentifier)
    : { ...preferences };
  return {
    preferences: next,
    voiceIdentifier: next[getVoiceLanguageGroup(nextLanguage)] ?? null,
  };
}

interface SpeechCallbacks {
  onTranscript: (text: string, isFinal: boolean) => void;
  /** Keep the native recognizer alive across final segments for Live Voice Conversation. */
  continuous?: boolean;
  /**
   * Return false once the owning voice session was stopped/replaced. Continuous
   * recognizer restarts are then abandoned instead of reopening the microphone.
   */
  shouldContinue?: () => boolean;
  onConfidence?: (confidence: number | null) => void;
  onError?: (errorType?: string) => void;
  onDone?: () => void;
  onWakeWordDetected?: () => void;
  lang?: string;
}

type RecognitionInstance = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  onstart?: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type RecognitionResultLike = {
  isFinal: boolean;
  0?: { transcript?: unknown; confidence?: unknown };
  length: number;
};

type RecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
};

function recognitionConstructor(): (new () => RecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const scoped = window as unknown as Record<string, unknown>;
  const ctor = scoped.SpeechRecognition ?? scoped.webkitSpeechRecognition;
  return typeof ctor === 'function'
    ? (ctor as new () => RecognitionInstance)
    : null;
}

export function isDictationAvailable(): boolean {
  const os = getPlatformOS();
  const nativeModule = getSpeechRecognitionModule();
  if (os !== 'web' && os !== 'node') {
    return nativeModule?.isRecognitionAvailable?.() ?? false;
  }
  // Web builds must use the browser's Web Speech API. An Expo native module
  // may be bundled in the web app but cannot provide a working browser recognizer.
  if (os === 'web') return recognitionConstructor() !== null;
  return (nativeModule?.isRecognitionAvailable?.() ?? false) || recognitionConstructor() !== null;
}

export function isReadAloudAvailable(): boolean {
  const os = getPlatformOS();
  const speechModule = getSpeechModule();
  if (os !== 'web' && os !== 'node') {
    return typeof speechModule?.speak === 'function';
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    return typeof window.speechSynthesis?.speak === 'function';
  }
  return false;
}

/**
 * Check microphone permission state on Native Android/iOS or Browser Web.
 */
export async function checkMicrophonePermission(): Promise<'granted' | 'denied' | 'prompt' | 'unsupported'> {
  const os = getPlatformOS();
  const nativeModule = getSpeechRecognitionModule();
  if (os !== 'web' && os !== 'node' && nativeModule) {
    try {
      const res = await nativeModule.getPermissionsAsync();
      if (res.status === 'granted') return 'granted';
      if (res.status === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }

  if (typeof window === 'undefined') return 'unsupported';
  if (navigator?.permissions?.query) {
    try {
      const result = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      return result.state;
    } catch {
      // Fallback to prompt
    }
  }
  return 'prompt';
}

/** Detect "Oi" / "ওহে" / "Badboy" / "JARVIS" wake phrase in transcript string */
export function containsWakePhrase(text: string): boolean {
  const normalized = text.toLowerCase().trim();
  const patterns = [
    /(?:^|[^\p{L}\p{N}])oi(?:[^\p{L}\p{N}]|$)/iu,
    /(?:^|[^\p{L}\p{N}])ওহে(?:[^\p{L}\p{N}]|$)/iu,
    /(?:^|[^\p{L}\p{N}])badboy(?:[^\p{L}\p{N}]|$)/iu,
    /(?:^|[^\p{L}\p{N}])ব্যাডবয়(?:[^\p{L}\p{N}]|$)/iu,
    /(?:^|[^\p{L}\p{N}])jarvis(?:[^\p{L}\p{N}]|$)/iu,
    /(?:^|[^\p{L}\p{N}])জারভিস(?:[^\p{L}\p{N}]|$)/iu,
  ];
  return patterns.some((pattern) => pattern.test(normalized));
}

/** User-friendly localized Bangla error messages for voice recognition issues */
export function getVoiceErrorMessage(errorType?: string): string {
  let message: string;
  switch (errorType) {
    case 'not-allowed':
    case 'permission-denied':
    case 'denied':
    case 'permission_denied':
      message = 'মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। ব্রাউজার বা ডিভাইসের Settings থেকে Microphone অনুমতি সক্রিয় করুন।'; break;
    case 'no-speech':
    case 'no_match':
    case 'speech_timeout':
      message = 'কোনো কথা শোনা যায়নি। আবার চেষ্টা করুন।'; break;
    case 'network':
    case 'network_failure':
    case 'server':
      message = 'ভয়েস রিকগনিশন সার্ভারে সংযোগ হচ্ছে না। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'; break;
    case 'audio-capture':
    case 'audio_extra':
      message = 'মাইক্রোফোন ডিভাইসটি পাওয়া যায়নি বা অন্য অ্যাপ ব্যবহার করছে।'; break;
    case 'aborted':
      message = 'ভয়েস গ্রহণ ব্যবহারকারী দ্বারা বন্ধ করা হয়েছে।'; break;
    case 'service-not-allowed':
    case 'language-not-supported':
      message = 'এই ভাষায় Android-এর স্পিচ সার্ভিস সাড়া দেয়নি। Badboy-এর ভাষা বাটন থেকে অন্য ভাষা বেছে নিন; ফোনের Settings → Google → Voice বা Speech Services by Google-এ ভাষা ডাউনলোড/সক্রিয় করুন। সব ভাষা সব ফোনে উপলভ্য নয়।'; break;
    case 'busy':
    case 'recognizer-busy':
      message = 'ভয়েস সার্ভিস ব্যস্ত আছে। অন্য কোনো অ্যাপের মাইক্রোফোন ব্যবহার বন্ধ করে আবার চেষ্টা করুন।'; break;
    case 'client':
    case 'unknown':
      message = 'Android-এর Speech Recognition সার্ভিস চালু হতে পারেনি। Google app ও Speech Services by Google আপডেট করে ফোন পুনরায় চালু করুন।'; break;
    case 'start_failed':
    case 'speech_error':
    case 'recognition-service-not-available':
    case 'service-not-available':
      message = 'Android-এর Speech Recognition চালু হয়নি। Microphone অনুমতি দিন; Google app ও Speech Services by Google সক্রিয়/আপডেট করুন, ইন্টারনেট পরীক্ষা করে ফোন পুনরায় চালু করুন। তারপরও না হলে ফোনের Speech Recognition provider-এ সমস্যা থাকতে পারে।'; break;
    case 'unsupported':
    case 'not_supported':
      message = 'এই ডিভাইসে বা ব্রাউজারে ভয়েস রিকগনিশন সমর্থিত নয়। Google Speech Services বা উপযুক্ত সার্ভিস ইনস্টল আছে কিনা যাচাই করুন।'; break;
    default:
      message = 'ভয়েস ইনপুটে সমস্যা হয়েছে। পুনরায় চেষ্টা করুন।'; break;
  }
  return errorType ? `${message} (Error code: ${errorType})` : message;
}
/**
 * Note on Background Listening Limitations:
 * Web Speech API and Native Mobile Speech Recognition run while the application is active in the foreground.
 * Continuous background listening, lock-screen activation, or hardware wake-word triggering on mobile devices
 * requires a dedicated native Android/iOS background service / DSP chip hardware integration.
 * In this app, real-time "Oi" wake-word detection triggers dynamically during active foreground dictation sessions.
 */

/** Choose the highest-confidence native speech alternative; preserve provider order when confidence is absent. */
export function selectBestRecognitionTranscript(
  results: Array<{ transcript?: string; confidence?: number }>,
): string {
  let bestTranscript = '';
  let bestConfidence = Number.NEGATIVE_INFINITY;
  for (const result of results) {
    const transcript = typeof result?.transcript === 'string' ? result.transcript : '';
    if (!transcript.trim()) continue;
    const confidence = typeof result.confidence === 'number' && Number.isFinite(result.confidence)
      ? result.confidence
      : Number.NEGATIVE_INFINITY;
    if (!bestTranscript || confidence > bestConfidence) {
      bestTranscript = transcript;
      bestConfidence = confidence;
    }
  }
  return bestTranscript;
}

/** Start one dictation turn with wake-phrase detection and error handling. Returns a cancel function. */
export function dictateOnce(callbacks: SpeechCallbacks): () => void {
  const os = getPlatformOS();
  // Watchdog for speech providers that never emit `end`, which otherwise leaves
  // the microphone spinner active indefinitely. Reset while transcript activity arrives.
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  const clearWatchdog = () => {
    if (watchdog) clearTimeout(watchdog);
    watchdog = null;
  };
  const resetWatchdog = (
    stop: () => void,
    cleanup?: () => void,
    finish?: () => void,
    errorType: string | (() => string) = 'no-speech',
    timeoutMs: number = callbacks.continuous ? 120000 : 15000,
  ) => {
    clearWatchdog();
    watchdog = setTimeout(() => {
      // Remove native listeners before stopping/aborting so a synchronous
      // error or end event cannot report a second completion for this turn.
      cleanup?.();
      try { stop(); } catch { /* recognizer may already be stopped */ }
      // Match the terminal error path: onDone runs first so the UI can clear
      // the native session before onError decides whether to retry through the
      // recorded-audio fallback.
      finish?.();
      callbacks.onError?.(typeof errorType === 'function' ? errorType() : errorType);
    }, timeoutMs);
  };
  const nativeModule = getSpeechRecognitionModule();
  // Never route browser sessions through the Expo native module, even if it
  // reports availability in a web bundle. Chrome must use Web Speech API.
  const useNative = os !== 'web' && os !== 'node' && Boolean(nativeModule);

  if (useNative && nativeModule) {
    let finished = false;
    let cancelRequested = false;
    let hasReceivedTranscript = false;
    let retryingWithFallback = false;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let listenersAttached = false;
    // True once the current recognizer's start() resolved. The attempt watchdog
    // uses it to tell a real startup failure from post-start microphone silence.
    let attemptStarted = false;
    // Monotonic id for each native recognizer attempt. Listeners capture the
    // id that was current when they were registered, so a callback already
    // queued by an abandoned provider cannot finish or fail the retried one.
    let attemptGeneration = 0;
    let recognitionLanguage = normalizeSpeechLocale(callbacks.lang ?? 'bn-BD') || 'bn-BD';
    let recognitionServicePackage: string | undefined;
    let androidLanguageSwitchOptions: AndroidSpeechLanguageSwitchOptions | null = null;
    let recognitionPlans: AndroidSpeechRecognitionPlan[] | null = null;
    let planIndex = 0;
    // A stopped/replaced session must not be revived by a delayed recognizer
    // restart or provider-retry timer.
    const canContinue = () => callbacks.shouldContinue?.() !== false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearWatchdog();
      if (restartTimer) clearTimeout(restartTimer);
      if (retryTimer) clearTimeout(retryTimer);
      restartTimer = null;
      retryTimer = null;
      callbacks.onDone?.();
    };

    const subscriptions: Array<{ remove: () => void }> = [];
    const cleanup = () => {
      listenersAttached = false;
      subscriptions.forEach((sub) => {
        try {
          sub.remove();
        } catch {
          // Ignore removal errors
        }
      });
      subscriptions.length = 0;
    };

    const currentPlan = (): AndroidSpeechRecognitionPlan => {
      const plans = recognitionPlans ?? [];
      return plans[Math.min(planIndex, Math.max(0, plans.length - 1))] ?? {
        language: recognitionLanguage,
        languageSwitchOptions: null,
      };
    };

    const applyCurrentPlan = () => {
      const plan = currentPlan();
      recognitionLanguage = plan.language;
      recognitionServicePackage = plan.servicePackage;
      androidLanguageSwitchOptions = plan.languageSwitchOptions;
    };

    const canAdvanceToFallback = (errorType: string) => {
      if (finished || cancelRequested || hasReceivedTranscript) return false;
      if (!['language-not-supported', 'service-not-allowed', 'client', 'start_failed'].includes(errorType)) return false;
      const plans = recognitionPlans ?? [];
      return planIndex + 1 < plans.length;
    };

    const scheduleFallbackAttempt = (reason: string) => {
      if (!canContinue()) return false;
      if (!canAdvanceToFallback(reason)) return false;
      planIndex += 1;
      retryingWithFallback = true;
      attemptGeneration += 1;
      clearWatchdog();
      if (restartTimer) clearTimeout(restartTimer);
      if (retryTimer) clearTimeout(retryTimer);
      restartTimer = null;
      retryTimer = null;
      // Detach the abandoned recognizer before aborting. Otherwise a late
      // `end`/`error` from the previous provider can be mistaken for the next
      // attempt and silently finish the turn.
      cleanup();
      try {
        nativeModule.abort();
      } catch {
        // The previous recognizer may already be closed.
      }
      console.warn('[BadboyVoice] Trying the next Android speech provider', {
        reason,
        nextService: currentPlan().servicePackage ?? 'system-default',
        nextLanguage: currentPlan().language,
      });
      // Give the previous service time to release the microphone, then
      // reattach listeners so the retry starts with a clean event history.
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (finished || cancelRequested) return;
        if (!canContinue()) {
          cleanup();
          finish();
          return;
        }
        retryingWithFallback = false;
        registerNativeListeners();
        void startCurrentNativeAttempt();
      }, 300);
      return true;
    };

    const scheduleNativeRestart = (): boolean => {
      if (!canContinue()) return false;
      if (!shouldRestartContinuousRecognition(Boolean(callbacks.continuous), finished, cancelRequested)) return false;
      if (restartTimer) return true;
      clearWatchdog();
      attemptGeneration += 1;
      // Detach the finished segment so a late callback cannot fire twice
      // while the next segment is starting.
      cleanup();
      restartTimer = setTimeout(() => {
        restartTimer = null;
        if (finished || cancelRequested) return;
        if (!canContinue()) {
          cleanup();
          finish();
          return;
        }
        registerNativeListeners();
        void startCurrentNativeAttempt();
      }, 350);
      return true;
    };

    async function startCurrentNativeAttempt(): Promise<void> {
      if (finished || cancelRequested || !canContinue()) return;
      applyCurrentPlan();
      attemptStarted = false;
      // A start that never resolves is a startup failure; once start() resolves,
      // the same window means the microphone is open but nobody spoke, which
      // must stay a no-speech result instead of reopening the recorder.
      resetWatchdog(
        () => nativeModule.abort(),
        cleanup,
        finish,
        () => (attemptStarted ? NATIVE_SILENCE_TIMEOUT_ERROR : 'start_failed'),
        callbacks.continuous ? 120000 : 15000,
      );
      try {
        // Some native module versions return a promise from start(). Await it so
        // rejected startup errors are caught by this function's error handler.
        await invokeSpeechRecognitionStart(() => nativeModule.start({
          lang: recognitionLanguage,
          interimResults: true,
          // Android 13+ supports the platform continuous mode. On older Android,
          // the end event restarts one-shot recognition without overlapping sessions.
          continuous: Boolean(callbacks.continuous && supportsNativeContinuousRecognition()),
          maxAlternatives: 5,
          ...(recognitionServicePackage && os === 'android' ? { androidRecognitionServicePackage: recognitionServicePackage } : {}),
          ...(androidLanguageSwitchOptions ?? {}),
        }));
        if (finished || cancelRequested) return;
        if (!canContinue()) {
          cleanup();
          finish();
          return;
        }
        attemptStarted = true;
        // Re-arm from the moment the recognizer actually started listening.
        if (!finished && !cancelRequested) {
          resetWatchdog(
            () => nativeModule.abort(),
            cleanup,
            finish,
            NATIVE_SILENCE_TIMEOUT_ERROR,
            callbacks.continuous ? 120000 : 15000,
          );
        }
      } catch (cause) {
        if (finished || cancelRequested) return;
        console.error('[BadboyVoice] Failed to initialize native speech recognition', {
          error: cause instanceof Error ? cause.message : String(cause),
          platform: os,
          language: recognitionLanguage,
          service: recognitionServicePackage ?? 'system-default',
        });
        if (scheduleFallbackAttempt('start_failed')) return;
        cleanup();
        finish();
        callbacks.onError?.('start_failed');
      }
    }

    const readDefaultServicePackage = (): string | undefined => {
      try {
        const packageName = nativeModule.getDefaultRecognitionService?.()?.packageName;
        return typeof packageName === 'string' && packageName.trim() ? packageName.trim() : undefined;
      } catch {
        return undefined;
      }
    };

    const readAvailableServicePackages = (): string[] => {
      try {
        const services = nativeModule.getSpeechRecognitionServices?.();
        return Array.isArray(services)
          ? services.filter((pkg): pkg is string => typeof pkg === 'string' && pkg.trim().length > 0)
          : [];
      } catch {
        return [];
      }
    };

    const queryProviderLocales = async (
      servicePackage: string | undefined,
      allowEmptyAsUnknown: boolean,
    ): Promise<{ supportedLocales: string[] | null; installedLocales: string[] | null }> => {
      const apiLevel = getAndroidApiLevel(getPlatformVersion());
      if (apiLevel === null || apiLevel < 33 || typeof nativeModule.getSupportedLocales !== 'function') {
        return { supportedLocales: null, installedLocales: null };
      }
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const support = await Promise.race([
          nativeModule.getSupportedLocales(servicePackage ? { androidRecognitionServicePackage: servicePackage } : {}),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('locale query timed out')), 1200);
          }),
        ]);
        if (finished) return { supportedLocales: null, installedLocales: null };
        const installed = Array.isArray(support?.installedLocales)
          ? support.installedLocales.filter((locale: unknown): locale is string => typeof locale === 'string' && locale.trim().length > 0)
          : [];
        const locales = Array.isArray(support?.locales)
          ? support.locales.filter((locale: unknown): locale is string => typeof locale === 'string' && locale.trim().length > 0)
          : [];
        const merged = [...new Set([...locales, ...installed])];
        if (merged.length === 0 && allowEmptyAsUnknown) {
          return { supportedLocales: null, installedLocales: installed };
        }
        return { supportedLocales: merged, installedLocales: installed };
      } catch (error) {
        console.warn('[BadboyVoice] Could not query Android speech provider locales', {
          service: servicePackage ?? 'system-default',
          error: error instanceof Error ? error.message : String(error),
        });
        return { supportedLocales: null, installedLocales: null };
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const resolveNativePlans = async (): Promise<AndroidSpeechRecognitionPlan[]> => {
      const requested = normalizeSpeechLocale(callbacks.lang ?? 'bn-BD') || 'bn-BD';
      if (os !== 'android') {
        return [{ language: requested, languageSwitchOptions: null }];
      }
      const defaultService = readDefaultServicePackage();
      const availableServices = readAvailableServicePackages();
      const serviceCandidates = getAndroidSpeechRecognitionServiceCandidates(availableServices);
      if (defaultService === 'com.google.android.as' && !serviceCandidates.includes('com.google.android.as')) {
        serviceCandidates.push('com.google.android.as');
      }

      const services = await Promise.all(serviceCandidates.map(async (servicePackage) => {
        // For the system default, query the actual default package when known.
        // Querying `{}` falls back to Android's on-device recognizer, which may
        // report a different locale set than the online default service.
        const queryPackage = servicePackage ?? defaultService;
        const support = await queryProviderLocales(
          queryPackage,
          servicePackage === undefined && !defaultService,
        );
        return {
          packageName: servicePackage,
          supportedLocales: support.supportedLocales,
          installedLocales: support.installedLocales,
        };
      }));

      return buildAndroidSpeechRecognitionPlans({
        platformOS: os,
        platformVersion: getPlatformVersion(),
        selectedLanguage: requested,
        services,
      });
    };

    function registerNativeListeners() {
      if (listenersAttached) return;
      listenersAttached = true;
      const generation = attemptGeneration;
      const resSub = nativeModule.addListener(
        'result',
        (event: { results?: Array<{ transcript?: string; confidence?: number }>; isFinal?: boolean }) => {
          if (generation !== attemptGeneration || retryingWithFallback || finished || cancelRequested) return;
          if (!canContinue()) {
            cleanup();
            finish();
            return;
          }
          const results = event.results ?? [];
          if (!results.length) return;
          const transcript = selectBestRecognitionTranscript(results);
          const isFinal = event.isFinal ?? false;
          if (transcript) {
            hasReceivedTranscript = true;
            // Continuous voice mode must survive normal pauses between phrases;
            // one-shot dictation still completes promptly after 15s of silence.
            resetWatchdog(
              () => nativeModule.abort(),
              cleanup,
              finish,
              'no-speech',
              callbacks.continuous ? 120000 : 15000,
            );
          }

          if (transcript) {
            const selected = results.find((result) => result?.transcript === transcript);
            const confidence = typeof selected?.confidence === 'number' && Number.isFinite(selected.confidence)
              ? selected.confidence
              : null;
            callbacks.onConfidence?.(confidence);
            if (containsWakePhrase(transcript)) {
              callbacks.onWakeWordDetected?.();
            }
            callbacks.onTranscript(transcript, isFinal);
          }

          if (isFinal && !callbacks.continuous) {
            // Detach first: some Android recognizers emit an error/end event
            // synchronously from stop(), which would otherwise fail a turn that
            // already delivered its final transcript.
            cleanup();
            try {
              nativeModule.stop();
            } catch {
              // Ignore
            }
            finish();
          }
        },
      );
      subscriptions.push(resSub);

      const errSub = nativeModule.addListener('error', (event: { error?: string; message?: string }) => {
        if (generation !== attemptGeneration || retryingWithFallback || finished || cancelRequested) return;
        if (!canContinue()) {
          cleanup();
          finish();
          return;
        }
        // Keep diagnostic details in Android logs without logging recognized speech.
        const errorType = event?.error ?? 'speech_error';
        console.error('[BadboyVoice] Native speech-recognition error', {
          error: errorType,
          message: event?.message ?? null,
          platform: os,
          language: recognitionLanguage,
          service: recognitionServicePackage ?? 'system-default',
        });
        // A provider that cannot use the selected locale is not a dead end:
        // retry the next installed service (Google on-device/online) without
        // showing a false language-not-supported error to the user.
        if (scheduleFallbackAttempt(errorType)) return;
        // Recover from provider silence/network interruptions in Live Voice mode.
        // Keep listeners attached and restart only after this recognizer reports its error.
        if (callbacks.continuous && !cancelRequested && ['no-speech', 'no_match', 'network', 'speech_timeout'].includes(errorType)) {
          if (scheduleNativeRestart()) return;
          cleanup();
          finish();
          return;
        }
        cleanup();
        if (hasReceivedTranscript && (errorType === 'no-speech' || errorType === 'no_match')) {
          finish();
          return;
        }
        finish();
        callbacks.onError?.(errorType);
      });
      subscriptions.push(errSub);

      const endSub = nativeModule.addListener('end', () => {
        if (generation !== attemptGeneration || retryingWithFallback || finished || cancelRequested) return;
        if (scheduleNativeRestart()) {
          // Android recognizers may terminate a segment after silence/provider limits.
          // Restart only after the previous native session has emitted end.
          return;
        }
        cleanup();
        finish();
      });
      subscriptions.push(endSub);
    }

    const startNative = async () => {
      // Start the watchdog before provider discovery or permission requests. Both
      // native calls can stall on some Android speech providers; without this,
      // the UI can remain in its listening state forever before recognition starts.
      // The permission dialog is user-paced, so give it a much longer first window
      // and re-arm a shorter one once permission has been resolved.
      resetWatchdog(() => nativeModule.abort(), cleanup, finish, 'start_failed', 60000);
      let permission: { granted?: boolean } | null = null;
      let permissionCheckFailed = false;
      try {
        // Android's request path always launches the system permission
        // activity, even when RECORD_AUDIO is already granted. That focus
        // switch pauses foreground TTS (Test Voice / reply playback) and
        // cancels it. Reuse an existing grant and only prompt when needed.
        permission = typeof nativeModule.getPermissionsAsync === 'function'
          ? await nativeModule.getPermissionsAsync()
          : null;
      } catch (cause) {
        if (finished || cancelRequested) return;
        permissionCheckFailed = true;
        console.warn('[BadboyVoice] Native speech permission check failed; requesting permission', {
          error: cause instanceof Error ? cause.message : String(cause),
          platform: os,
        });
      }
      if (finished || cancelRequested) return;
      if (!permission?.granted) {
        try {
          permission = await nativeModule.requestPermissionsAsync();
        } catch (cause) {
          if (finished || cancelRequested) return;
          console.error('[BadboyVoice] Native speech permission request failed', {
            error: cause instanceof Error ? cause.message : String(cause),
            platform: os,
            permissionCheckFailed,
          });
          cleanup();
          finish();
          callbacks.onError?.('permission-denied');
          return;
        }
      }
      if (finished || cancelRequested) return;
      if (!permission?.granted) {
        finish();
        callbacks.onError?.('permission-denied');
        return;
      }

      // Provider discovery is bounded by per-service queries; this watchdog is
      // only a final guard if a native locale API itself never settles.
      resetWatchdog(() => nativeModule.abort(), cleanup, finish, 'start_failed', 30000);
      try {
        recognitionPlans = await resolveNativePlans();
      } catch (cause) {
        // Locale discovery is an optimization, never a gate. Always keep one
        // attempt with the user's selected language.
        console.warn('[BadboyVoice] Android speech provider discovery failed; trying the selected language', {
          error: cause instanceof Error ? cause.message : String(cause),
        });
        recognitionPlans = [{
          language: normalizeSpeechLocale(callbacks.lang ?? 'bn-BD') || 'bn-BD',
          languageSwitchOptions: null,
        }];
      }
      if (finished || cancelRequested) return;
      try {
        registerNativeListeners();
        await startCurrentNativeAttempt();
      } catch (cause) {
        // A listener/start failure outside the individual try blocks must not
        // become an unhandled rejection that leaves the UI spinner running.
        if (finished || cancelRequested) return;
        console.error('[BadboyVoice] Failed to start native speech recognition', {
          error: cause instanceof Error ? cause.message : String(cause),
          platform: os,
          language: recognitionLanguage,
        });
        cleanup();
        finish();
        callbacks.onError?.('start_failed');
      }
    };

    void startNative();

    return () => {
      cancelRequested = true;
      if (restartTimer) clearTimeout(restartTimer);
      if (retryTimer) clearTimeout(retryTimer);
      restartTimer = null;
      retryTimer = null;
      // Detach before aborting so a synchronous native callback cannot report
      // an error or completion for a turn the user already cancelled.
      cleanup();
      try {
        nativeModule.abort();
      } catch {
        // Ignore abort error
      }
      finish();
    };
  }

  // Web Speech API fallback for web browsers
  const Ctor = recognitionConstructor();
  if (!Ctor) {
    callbacks.onError?.('unsupported');
    callbacks.onDone?.();
    return () => undefined;
  }

  const recognition = new Ctor();
  recognition.lang = callbacks.lang ?? 'bn-BD';
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  // Surface which browser recognizer implementation is active. PR #24 expects
  // the diagnostic payload to include the recognizer name; never log speech.
  const recognizerName = Ctor.name || 'SpeechRecognition';

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearWatchdog();
    callbacks.onDone?.();
  };

  recognition.onstart = () => {
    console.info('[BadboyVoice] Web Speech API started', {
      recognizer: recognizerName,
      language: recognition.lang,
      secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    });
  };

  let hasReceivedTranscript = false;

  recognition.onresult = (event: RecognitionEventLike) => {
    let finalText = '';
    let interimText = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const transcript =
        typeof result[0]?.transcript === 'string' ? (result[0].transcript as string) : '';
      if (result.isFinal) finalText += transcript;
      else interimText += transcript;
    }
    const combined = `${finalText}${interimText}`.trim();
    if (combined) {
      const selectedResult = event.results[event.resultIndex]?.[0];
      const confidence = typeof selectedResult?.confidence === 'number' && Number.isFinite(selectedResult.confidence)
        ? selectedResult.confidence
        : null;
      callbacks.onConfidence?.(confidence);
      hasReceivedTranscript = true;
      resetWatchdog(() => recognition.abort(), undefined, finish);
    }

    if (combined) {
      if (containsWakePhrase(combined)) {
        callbacks.onWakeWordDetected?.();
      }
      callbacks.onTranscript(combined, finalText.length > 0 && !interimText);
    }

    if (finalText && !interimText) {
      try {
        recognition.stop();
      } catch {
        // Already stopped.
      }
      finish();
    }
  };

  recognition.onerror = (evt) => {
    const errorType = evt?.error ?? 'speech_error';
    console.error('[BadboyVoice] Web Speech API error', {
      error: errorType,
      message: evt?.message ?? null,
      recognizer: recognizerName,
      language: recognition.lang,
      secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    });
    // If a transcript was already captured and user stopped speaking, Chrome can emit
    // 'no-speech' right at silence cutoff. Suppress 'no-speech' if we already got speech.
    if (finished) return;
    if (hasReceivedTranscript && (errorType === 'no-speech' || errorType === 'aborted')) {
      finish();
      return;
    }
    finish();
    if (errorType === 'aborted') return;
    callbacks.onError?.(errorType);
  };

  recognition.onend = () => {
    console.info('[BadboyVoice] Web Speech API ended', { recognizer: recognizerName, language: recognition.lang });
    finish();
  };

  try {
    resetWatchdog(() => recognition.abort(), undefined, finish);
    recognition.start();
  } catch (cause) {
    console.error('[BadboyVoice] Web speech-recognition start failed', {
      error: cause instanceof Error ? cause.message : String(cause),
      language: callbacks.lang ?? 'bn-BD',
    });
    finish();
    callbacks.onError?.('start_failed');
  }

  return () => {
    try {
      recognition.abort();
    } catch {
      // Already ended.
    }
    finish();
  };
}

export const VOICE_SILENCE_THRESHOLD_DBFS = -45;
export const VOICE_SILENCE_DURATION_MS = 1400;
export const VOICE_ACTIVITY_CONFIRMATION_FRAMES = 3;
export const VOICE_ACTIVITY_CONFIRMATION_WINDOW_MS = 1200;

/** Ignore missing, non-finite, and below-threshold meter samples as non-speech frames. */
export function isVoiceActivityFrame(metering: number | null | undefined): boolean {
  return typeof metering === 'number' && Number.isFinite(metering) && metering > VOICE_SILENCE_THRESHOLD_DBFS;
}

export interface VoiceActivityWindowState {
  frameCount: number;
  startedAt: number;
  confirmed: boolean;
}

/** Track consecutive above-threshold samples; silence or a long gap resets confirmation. */
export function updateVoiceActivityWindow(
  metering: number | null | undefined,
  now: number,
  frameCount: number,
  startedAt: number,
): VoiceActivityWindowState {
  if (!isVoiceActivityFrame(metering) || !Number.isFinite(now)) {
    return { frameCount: 0, startedAt: 0, confirmed: false };
  }
  const withinWindow = startedAt > 0 &&
    now >= startedAt &&
    now - startedAt <= VOICE_ACTIVITY_CONFIRMATION_WINDOW_MS;
  const nextStartedAt = withinWindow ? startedAt : now;
  const nextFrameCount = withinWindow ? frameCount + 1 : 1;
  return {
    frameCount: nextFrameCount,
    startedAt: nextStartedAt,
    confirmed: shouldConfirmVoiceActivity(nextFrameCount, now - nextStartedAt),
  };
}

/** Require multiple recent energy frames so a single impact is not treated as speech. */
export function shouldConfirmVoiceActivity(
  frameCount: number,
  windowDurationMs: number,
): boolean {
  return Number.isInteger(frameCount) &&
    frameCount >= VOICE_ACTIVITY_CONFIRMATION_FRAMES &&
    Number.isFinite(windowDurationMs) &&
    windowDurationMs >= 0 &&
    windowDurationMs <= VOICE_ACTIVITY_CONFIRMATION_WINDOW_MS;
}

/** Finalize a recording only after it was observed running and then stopped. */
export function shouldFinalizeStoppedVoiceRecording(
  recordingStarted: boolean,
  transcriptionInFlight: boolean,
  isRecording: boolean,
  recordingObservedAt: number,
): boolean {
  return recordingStarted && !transcriptionInFlight && !isRecording && recordingObservedAt > 0;
}

export function updateVoiceRecordingLifecycle(
  isWeb: boolean,
  recordingStarted: boolean,
  transcriptionInFlight: boolean,
  isRecording: boolean,
  lastVoiceActivityAt: { current: number },
  now: number,
  onFinalize: () => void,
): boolean {
  if (isWeb || !recordingStarted || transcriptionInFlight) return false;
  if (shouldFinalizeStoppedVoiceRecording(recordingStarted, transcriptionInFlight, isRecording, lastVoiceActivityAt.current)) {
    onFinalize();
    return false;
  }
  if (!isRecording) return false;
  if (lastVoiceActivityAt.current === 0) lastVoiceActivityAt.current = now;
  return true;
}

/** True only after speech was detected and the microphone stayed below the
 * configured dBFS threshold for the complete silence window. */
export function shouldStopVoiceRecordingForSilence(
  metering: number | null | undefined,
  speechDetected: boolean,
  lastVoiceActivityAt: number,
  now = Date.now(),
): boolean {
  if (typeof metering !== 'number' || !Number.isFinite(metering)) return false;
  if (metering > VOICE_SILENCE_THRESHOLD_DBFS) return false;
  return speechDetected &&
    lastVoiceActivityAt > 0 &&
    now - lastVoiceActivityAt >= VOICE_SILENCE_DURATION_MS;
}


export interface SpeechLifecycleCallbacks {
  onStart?: () => void;
  onDone?: () => void;
  onError?: (error: unknown) => void;
  /**
   * Called once when an active utterance is interrupted by stopSpeaking(),
   * including when a new speak() replaces the previous one. Without this,
   * callers awaiting speech completion stayed pending forever after Stop.
   */
  onStopped?: () => void;
}

/** Bound playback watchdogs while allowing longer assistant replies to finish. */
export function getSpeechPlaybackTimeoutMs(textLength: number): number {
  const safeLength = Number.isFinite(textLength) ? Math.max(0, Math.floor(textLength)) : 0;
  return Math.max(45_000, Math.min(240_000, safeLength * 100));
}

/** Installed device/browser voices; availability depends on the platform and speech provider. */
export interface AvailableSpeechVoice {
  identifier: string;
  name: string;
  language: string;
}

export async function getAvailableSpeechVoices(): Promise<AvailableSpeechVoice[]> {
  const os = getPlatformOS();
  if (os !== 'web' && os !== 'node') {
    const module = getSpeechModule();
    if (typeof module?.getAvailableVoicesAsync === 'function') {
      try {
        const voices = await module.getAvailableVoicesAsync();
        return (Array.isArray(voices) ? voices : [])
          .filter((voice: any) => typeof voice?.identifier === 'string' && typeof voice?.language === 'string')
          .map((voice: any) => ({
            identifier: voice.identifier,
            name: typeof voice.name === 'string' && voice.name.trim() ? voice.name : voice.identifier,
            language: voice.language,
          }))
          .sort((a: AvailableSpeechVoice, b: AvailableSpeechVoice) => a.name.localeCompare(b.name));
      } catch {
        return [];
      }
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      return window.speechSynthesis.getVoices()
        .map((voice) => ({ identifier: voice.voiceURI || voice.name, name: voice.name, language: voice.lang }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }
  return [];
}

/** Speak text through the device's native TTS engine or browser local voices. */
let activeCloudPlayer: { pause: () => void; release: () => void } | null = null;
let activeAppStateSubscription: { remove: () => void } | null = null;
let activeCloudSubscription: { remove: () => void } | null = null;
let activeCloudFile: { delete: () => void; uri: string } | null = null;
let activeWebAudio: HTMLAudioElement | null = null;
let activeWebAudioUrl: string | null = null;
let activeSpeechCleanup: (() => void) | null = null;
let activeSpeechStoppedSettle: (() => void) | null = null;
let speechRunId = 0;

/** True while Badboy TTS is being fetched/played (including cloud playback). */
export function isSpeechActive(): boolean {
  return activeSpeechStoppedSettle !== null;
}

/** Pause native wake-word inference while TTS plays so the detector never hears its own echo. */
function setPlaybackWakeSuppression(active: boolean): void {
  try {
    setWakeWordPlaybackActive(active);
  } catch {
    // Wake-word suppression is best-effort and must never break speech playback.
  }
}

export function shouldStopSpeechWhenAppLeavesForeground(state: string): boolean {
  return state !== 'active';
}

function releaseCloudPlayback(): void {
  if (activeCloudSubscription) {
    try { activeCloudSubscription.remove(); } catch { /* Ignore cleanup errors. */ }
    activeCloudSubscription = null;
  }
  if (activeCloudPlayer) {
    try { activeCloudPlayer.pause(); activeCloudPlayer.release(); } catch { /* Ignore cleanup errors. */ }
    activeCloudPlayer = null;
  }
  if (activeCloudFile) {
    try { activeCloudFile.delete(); } catch { /* Cache cleanup is best-effort. */ }
    activeCloudFile = null;
  }
}

function releaseAppStateSubscription(): void {
  if (activeAppStateSubscription) {
    try { activeAppStateSubscription.remove(); } catch { /* Ignore cleanup errors. */ }
    activeAppStateSubscription = null;
  }
}

function releaseWebPlayback(): void {
  if (activeWebAudio) {
    const audio = activeWebAudio;
    activeWebAudio = null;
    audio.onended = null;
    audio.onerror = null;
    try { audio.pause(); audio.src = ''; } catch { /* Ignore cleanup errors. */ }
  }
  if (activeWebAudioUrl) {
    try { URL.revokeObjectURL(activeWebAudioUrl); } catch { /* Ignore cleanup errors. */ }
    activeWebAudioUrl = null;
  }
}

/** Unicode block for Bangla (Bengali) script: [\u0980-\u09FF]. */
const BANGLA_SCRIPT_REGEX = /[\u0980-\u09FF]/;

/** Bangla voice locale used when the spoken text contains Bangla script. */
export const BANGLA_SPEECH_LANGUAGE = 'bn-BD';
/** Alternative Bangla voice locale; either satisfies automatic Bangla voice selection. */
export const BANGLA_SPEECH_LANGUAGE_ALT = 'bn-IN';
/** English voice locale used when the spoken text contains no Bangla script. */
export const ENGLISH_SPEECH_LANGUAGE = 'en-US';

export type AutoSpeechVoiceLanguage =
  | typeof BANGLA_SPEECH_LANGUAGE
  | typeof ENGLISH_SPEECH_LANGUAGE;

/** True when the text contains at least one Bangla (Bengali) character. */
export function containsBanglaText(text: string): boolean {
  return BANGLA_SCRIPT_REGEX.test(text);
}

/**
 * Automatic voice selection for the primary locales: Bangla text → bn-BD
 * (bn-IN also acceptable), otherwise → en-US.
 */
export function detectSpeechVoiceLanguage(text: string): AutoSpeechVoiceLanguage {
  return containsBanglaText(text) ? BANGLA_SPEECH_LANGUAGE : ENGLISH_SPEECH_LANGUAGE;
}

/**
 * Resolve the TTS locale without breaking the existing Bangla/English
 * auto-detection. Any other selected language is honored exactly, because
 * device TTS engines cannot infer Hindi/French/Arabic text reliably and the
 * previous English-only fallback made those languages sound wrong.
 */
export function resolveSpeechVoiceLanguage(text: string, requestedLanguage?: string): string {
  const requested = normalizeSpeechLocale(requestedLanguage ?? '');
  const requestedBase = requested ? getVoiceLanguageGroup(requested) : '';

  // Bangla/English retain the long-standing script auto-detection used by the
  // quick toggle. Every other selected locale is authoritative: a stray script
  // sample inside a French/Hindi/Arabic reply must not switch the whole voice.
  if (!requested) {
    return containsBanglaText(text) ? BANGLA_SPEECH_LANGUAGE : ENGLISH_SPEECH_LANGUAGE;
  }
  if (requestedBase === 'bn') {
    return containsBanglaText(text)
      ? (requested === 'bn' ? BANGLA_SPEECH_LANGUAGE : requested)
      : ENGLISH_SPEECH_LANGUAGE;
  }
  if (requestedBase === 'en') {
    return containsBanglaText(text)
      ? BANGLA_SPEECH_LANGUAGE
      : (requested === 'en' ? ENGLISH_SPEECH_LANGUAGE : requested);
  }
  return requested;
}

/**
 * Badboy's own cloud voice catalog (Owner decision, 2026-12-14): the voice
 * picker no longer lists the Android system TTS voices. These are curated
 * Microsoft Edge neural voices, streamed/downloaded on first play through
 * the worker speech endpoint (which validates the voice name). Presets are
 * the standard shelf: three female + three male voices per language group
 * where Edge offers them (Bangla currently offers two of each across
 * bn-BD/bn-IN). The first female voice of each language group is the
 * standard default for fresh installs with no saved choice.
 */
export interface BadboyVoicePreset {
  /** Stable identifier stored in settings, e.g. "edge:bn-BD-NabanitaNeural". */
  id: string;
  /** Edge neural voice name sent to the worker, e.g. "bn-BD-NabanitaNeural". */
  edgeVoice: string;
  language: string;
  gender: 'female' | 'male';
  label: string;
}

const badboyPreset = (edgeVoice: string, gender: 'female' | 'male', label: string): BadboyVoicePreset => ({
  id: `edge:${edgeVoice}`,
  edgeVoice,
  language: edgeVoice.split('-').slice(0, 2).join('-'),
  gender,
  label,
});

export const BADBOY_VOICE_CATALOG: BadboyVoicePreset[] = [
  badboyPreset('bn-BD-NabanitaNeural', 'female', 'মহিলা কণ্ঠ · Nabanita'),
  badboyPreset('bn-IN-AnanyaNeural', 'female', 'মহিলা কণ্ঠ · Ananya'),
  badboyPreset('bn-BD-PradeepNeural', 'male', 'পুরুষ কণ্ঠ · Pradeep'),
  badboyPreset('bn-IN-BashkarNeural', 'male', 'পুরুষ কণ্ঠ · Bashkar'),
  badboyPreset('en-US-AriaNeural', 'female', 'Female · Aria'),
  badboyPreset('en-US-JennyNeural', 'female', 'Female · Jenny'),
  badboyPreset('en-US-AmberNeural', 'female', 'Female · Amber'),
  badboyPreset('en-US-GuyNeural', 'male', 'Male · Guy'),
  badboyPreset('en-US-DavisNeural', 'male', 'Male · Davis'),
  badboyPreset('en-US-JasonNeural', 'male', 'Male · Jason'),
  badboyPreset('en-GB-SoniaNeural', 'female', 'Female · Sonia'),
  badboyPreset('en-GB-RyanNeural', 'male', 'Male · Ryan'),
  badboyPreset('en-IN-NeerjaNeural', 'female', 'Female · Neerja'),
  badboyPreset('en-IN-PrabhatNeural', 'male', 'Male · Prabhat'),
  badboyPreset('hi-IN-SwaraNeural', 'female', 'Female · Swara'),
  badboyPreset('hi-IN-MadhurNeural', 'male', 'Male · Madhur'),
  badboyPreset('ur-PK-UzmaNeural', 'female', 'Female · Uzma'),
  badboyPreset('ur-PK-AsadNeural', 'male', 'Male · Asad'),
  badboyPreset('ar-SA-ZariyahNeural', 'female', 'Female · Zariyah'),
  badboyPreset('ar-SA-HamedNeural', 'male', 'Male · Hamed'),
  badboyPreset('es-ES-ElviraNeural', 'female', 'Female · Elvira'),
  badboyPreset('es-ES-AlvaroNeural', 'male', 'Male · Alvaro'),
  badboyPreset('fr-FR-DeniseNeural', 'female', 'Female · Denise'),
  badboyPreset('fr-FR-HenriNeural', 'male', 'Male · Henri'),
  badboyPreset('de-DE-KatjaNeural', 'female', 'Female · Katja'),
  badboyPreset('de-DE-ConradNeural', 'male', 'Male · Conrad'),
  badboyPreset('ja-JP-NanamiNeural', 'female', 'Female · Nanami'),
  badboyPreset('ja-JP-KeitaNeural', 'male', 'Male · Keita'),
];

const BADBOY_EDGE_VOICE_PATTERN = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9]+Neural$/;

/** Extract the Edge voice name from a stored Badboy preset identifier, if any. */
export function cloudEdgeVoiceFromIdentifier(identifier?: string | null): string | null {
  if (!identifier?.startsWith('edge:')) return null;
  const edgeVoice = identifier.slice('edge:'.length);
  return BADBOY_EDGE_VOICE_PATTERN.test(edgeVoice) ? edgeVoice : null;
}

export function isBadboyVoiceIdentifier(identifier?: string | null): boolean {
  return cloudEdgeVoiceFromIdentifier(identifier) !== null;
}

/**
 * Standard Badboy presets (up to three female + three male) for a language,
 * grouped by base language so bn-BD and bn-IN voices sit in one shelf.
 */
export function badboyVoicePresetsForLanguage(language: string): { female: BadboyVoicePreset[]; male: BadboyVoicePreset[] } {
  const base = getVoiceLanguageGroup(normalizeSpeechLocale(language));
  const inGroup = BADBOY_VOICE_CATALOG.filter((preset) => getVoiceLanguageGroup(preset.language) === base);
  return {
    female: inGroup.filter((preset) => preset.gender === 'female').slice(0, 3),
    male: inGroup.filter((preset) => preset.gender === 'male').slice(0, 3),
  };
}

/** The standard default Badboy voice for a language: its first female preset. */
export function standardBadboyVoiceForLanguage(language: string): BadboyVoicePreset | null {
  return badboyVoicePresetsForLanguage(language).female[0] ?? null;
}

/** Prefer free cloud TTS; fall back to the existing device/browser TTS on failure. */
export interface SpeakOptions {
  /**
   * Voice-conversation turns (wake word / live bubble) legitimately run with
   * the app in the background — the bubble is the UI. Those callers opt in
   * here so playback is not stopped the moment the app leaves foreground.
   * Foreground-only callers (text auto-speak, settings samples) keep the
   * historical stop-on-background behaviour.
   */
  allowBackgroundPlayback?: boolean;
}

export function speak(
  text: string,
  lang = 'bn-BD',
  callbacks: SpeechLifecycleCallbacks = {},
  voiceIdentifier?: string | null,
  options?: SpeakOptions,
): boolean {
  // Sanitize once before provider selection so cloud, native/local and browser TTS
  // all receive identical speech-only text while the chat's visible source stays intact.
  const clean = sanitizeSpeechText(text.trim().slice(0, 4000));
  if (!clean) {
    callbacks.onError?.(new Error('পড়ে শোনানোর মতো কোনো লেখা নেই।'));
    return false;
  }
  const effectiveLang = resolveSpeechVoiceLanguage(clean, lang);
  // Installed voices are stored per language. Ignore one that belongs to a
  // different language than the text auto-detected (for example an English
  // voice while reading a Bangla reply); the system voice for effectiveLang
  // is the safe choice in that case.
  const selectedBase = getVoiceLanguageGroup(normalizeSpeechLocale(lang));
  const effectiveBase = getVoiceLanguageGroup(effectiveLang);
  // Badboy preset voices ("edge:...") are cloud voices: they go through the
  // worker speech endpoint (which downloads/streams the audio), never the
  // device TTS engine. A preset only applies when its language group matches
  // the effective speech language; otherwise the worker picks its standard
  // voice for the language (and any legacy device voice honours its old path).
  const cloudVoice = cloudEdgeVoiceFromIdentifier(voiceIdentifier);
  const cloudVoiceForText = cloudVoice && getVoiceLanguageGroup(cloudVoice) === effectiveBase ? cloudVoice : null;
  const useInstalledVoice = Boolean(voiceIdentifier) && !cloudVoice && selectedBase === effectiveBase;
  stopSpeaking();
  // Suspend native wake detection for the whole utterance (cloud fetch +
  // playback); the native gate keeps draining AudioRecord and adds a short
  // cooldown after release. Cleared on finish, failure or stop below.
  setPlaybackWakeSuppression(true);
  // Speech playback must not continue unexpectedly after the app moves to
  // background — unless this is a voice-conversation turn that explicitly
  // allows background (bubble) playback.
  if (!options?.allowBackgroundPlayback && getPlatformOS() !== 'web' && getPlatformOS() !== 'node') {
    try {
      const { AppState } = require('react-native') as typeof import('react-native');
      activeAppStateSubscription = AppState.addEventListener('change', (state) => {
        if (shouldStopSpeechWhenAppLeavesForeground(state)) stopSpeaking();
      });
    } catch { /* Native lifecycle integration may be unavailable in non-RN runtimes. */ }
  }
  const runId = speechRunId;
  let settled = false;
  let localWatchdog: ReturnType<typeof setTimeout> | null = null;
  let cloudWatchdog: ReturnType<typeof setTimeout> | null = null;
  const playbackTimeout = getSpeechPlaybackTimeoutMs(clean.length);
  const isCurrent = () => runId === speechRunId;
  const clearWatchdogs = () => {
    if (localWatchdog) clearTimeout(localWatchdog);
    if (cloudWatchdog) clearTimeout(cloudWatchdog);
    localWatchdog = null;
    cloudWatchdog = null;
  };
  activeSpeechCleanup = clearWatchdogs;
  const cleanup = () => {
    clearWatchdogs();
    releaseAppStateSubscription();
    releaseCloudPlayback();
    releaseWebPlayback();
    if (activeSpeechCleanup === clearWatchdogs) activeSpeechCleanup = null;
    if (activeSpeechStoppedSettle === settleStopped) activeSpeechStoppedSettle = null;
  };
  function settleStopped(): void {
    if (settled) return;
    settled = true;
    cleanup();
    setPlaybackWakeSuppression(false);
    try {
      callbacks.onStopped?.();
    } catch {
      // A caller callback must never break stopSpeaking cleanup for newer speech.
    }
  }
  const finish = () => {
    if (settled || !isCurrent()) return;
    settled = true;
    cleanup();
    setPlaybackWakeSuppression(false);
    callbacks.onDone?.();
  };
  const fail = (error: unknown) => {
    if (settled || !isCurrent()) return;
    settled = true;
    cleanup();
    setPlaybackWakeSuppression(false);
    callbacks.onError?.(error);
  };
  activeSpeechStoppedSettle = settleStopped;

  const speakLocally = () => {
    if (!isCurrent() || settled) return;
    if (cloudWatchdog) clearTimeout(cloudWatchdog);
    cloudWatchdog = null;
    releaseCloudPlayback();
    releaseWebPlayback();
    if (localWatchdog) clearTimeout(localWatchdog);
    localWatchdog = setTimeout(() => {
      fail(new Error('Local speech playback timed out.'));
    }, playbackTimeout);
    const os = getPlatformOS();
    const speechModule = getSpeechModule();
    if (os !== 'web' && os !== 'node' && speechModule) {
      try {
        speechModule.speak(clean, {
          language: effectiveLang, pitch: 1, rate: 1,
          ...(useInstalledVoice && voiceIdentifier ? { voice: voiceIdentifier } : {}),
          onStart: () => { if (isCurrent()) callbacks.onStart?.(); },
          onDone: finish, onStopped: finish,
          onError: (error: unknown) => fail(error),
        });
        return;
      } catch { /* Try browser fallback below. */ }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = effectiveLang;
        if (useInstalledVoice && voiceIdentifier) {
          const selectedVoice = window.speechSynthesis.getVoices().find((voice) => voice.voiceURI === voiceIdentifier || voice.name === voiceIdentifier);
          if (selectedVoice) utterance.voice = selectedVoice;
        }
        utterance.onstart = () => { if (isCurrent()) callbacks.onStart?.(); };
        utterance.onend = finish;
        utterance.onerror = (event) => fail(new Error(event.error || 'Browser TTS failed.'));
        window.speechSynthesis.speak(utterance);
        return;
      } catch (error) { fail(error); return; }
    }
    fail(new Error('Cloud TTS and local TTS are unavailable.'));
  };

  void (async () => {
    try {
      // Selected installed voices must use local TTS; cloud TTS cannot guarantee that voice.
      if (useInstalledVoice) {
        speakLocally();
        return;
      }
      // Lazy-load Expo-only modules so Node-based voice unit tests can import this file.
      // requestSpeech owns the single cloud timeout/abort so there is no second
      // competing watchdog with a different deadline or error message.
      const { requestSpeech } = require('./api') as typeof import('./api');
      const bytes = await requestSpeech(clean, effectiveLang, cloudVoiceForText ?? undefined);
      if (!isCurrent() || settled) return;
      if (typeof window !== 'undefined' && getPlatformOS() === 'web') {
        const audioBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        const url = URL.createObjectURL(new Blob([audioBuffer], { type: 'audio/mpeg' }));
        const audio = new Audio(url);
        activeWebAudio = audio;
        activeWebAudioUrl = url;
        audio.onended = finish;
        audio.onerror = speakLocally;
        cloudWatchdog = setTimeout(speakLocally, playbackTimeout);
        await audio.play();
        if (isCurrent() && !settled) callbacks.onStart?.();
        return;
      }
      const { createAudioPlayer } = require('expo-audio') as typeof import('expo-audio');
      const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
      const file = new File(Paths.cache, `badboy-tts-${Date.now()}.mp3`);
      file.create();
      activeCloudFile = file;
      await file.write(bytes);
      if (!isCurrent() || settled) {
        releaseCloudPlayback();
        return;
      }
      const player = createAudioPlayer({ uri: file.uri });
      activeCloudPlayer = player;
      activeCloudSubscription = player.addListener('playbackStatusUpdate', (status) => {
        if (!isCurrent() || settled) return;
        if (status.didJustFinish) {
          finish();
        } else if (status.error) {
          speakLocally();
        }
      });
      cloudWatchdog = setTimeout(speakLocally, playbackTimeout);
      player.play();
      if (isCurrent() && !settled) callbacks.onStart?.();
    } catch {
      speakLocally();
    }
  })();
  return true;
}

export function stopSpeaking(): void {
  // Capture and settle the active utterance exactly once. Callers awaiting a
  // speak() promise (for example a voice-turn reply or transcription turn)
  // must not stay pending after Stop or when a new utterance replaces it.
  const settleStopped = activeSpeechStoppedSettle;
  activeSpeechStoppedSettle = null;
  // Invalidate pending network requests and delayed playback callbacks.
  speechRunId += 1;
  activeSpeechCleanup?.();
  activeSpeechCleanup = null;
  releaseAppStateSubscription();
  releaseCloudPlayback();
  releaseWebPlayback();
  const os = getPlatformOS();
  const speechModule = getSpeechModule();
  if (os !== 'web' && os !== 'node' && speechModule) {
    try {
      speechModule.stop();
    } catch {
      // Ignore
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
  if (settleStopped) {
    try {
      settleStopped();
    } catch {
      // Ignore callback errors from a stopped utterance.
    }
  }
}
