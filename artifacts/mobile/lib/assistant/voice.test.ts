import assert from 'node:assert';
import test from 'node:test';
import {
  containsWakePhrase,
  shouldStopSpeechWhenAppLeavesForeground,
  getVoiceErrorMessage,
  getNextVoiceLanguage,
  toggleQuickVoiceLanguage,
  getVoiceLanguageGroup,
  rememberVoiceForLanguage,
  selectVoiceForLanguage,
  getVoiceLanguageLabel,
  VOICE_LANGUAGES,
  isDictationAvailable,
  isReadAloudAvailable,
  getSpeechPlaybackTimeoutMs,
  dictateOnce,
  checkMicrophonePermission,
  getAvailableSpeechVoices,
  shouldStopVoiceRecordingForSilence,
  shouldConfirmVoiceActivity,
  isVoiceActivityFrame,
  updateVoiceActivityWindow,
  VOICE_ACTIVITY_CONFIRMATION_FRAMES,
  VOICE_ACTIVITY_CONFIRMATION_WINDOW_MS,
  shouldFinalizeStoppedVoiceRecording,
  updateVoiceRecordingLifecycle,
  VOICE_SILENCE_DURATION_MS,
  supportsNativeContinuousRecognition,
  shouldRestartContinuousRecognition,
  getAndroidSpeechLanguageSwitchOptions,
  getAndroidApiLevel,
  getAndroidSpeechRecognitionServiceCandidates,
  buildAndroidSpeechRecognitionPlans,
  normalizeSpeechLocale,
  findCompatibleSpeechLocale,
  shouldFallbackToRecordedDictation,
  NATIVE_SILENCE_TIMEOUT_ERROR,
  shouldUseNativeAndroidDictation,
  resolveSpeechVoiceLanguage,
  containsBanglaText,
  detectSpeechVoiceLanguage,
} from './voice.ts';

test('voice preferences are remembered per language and restored when switching back', () => {
  const english = rememberVoiceForLanguage({}, 'en-US', 'english-voice');
  const switched = selectVoiceForLanguage(english, 'en-US', 'english-voice', 'bn-BD');
  assert.equal(switched.voiceIdentifier, null);
  const bengali = rememberVoiceForLanguage(switched.preferences, 'bn-BD', 'bengali-voice');
  const backToEnglish = selectVoiceForLanguage(bengali, 'bn-BD', 'bengali-voice', 'en-GB');
  assert.equal(backToEnglish.voiceIdentifier, 'english-voice');
  assert.equal(backToEnglish.preferences.en, 'english-voice');
  assert.equal(backToEnglish.preferences.bn, 'bengali-voice');
});

test('regional locale changes reuse the same language voice preference', () => {
  const switched = selectVoiceForLanguage({ en: 'english-voice' }, 'bn-BD', null, 'en-GB');
  assert.equal(switched.voiceIdentifier, 'english-voice');
});

test('choosing the default voice clears only that language preference', () => {
  const preferences = rememberVoiceForLanguage({ en: 'english-voice', bn: 'bengali-voice' }, 'en-US', null);
  assert.equal(preferences.en, undefined);
  assert.equal(preferences.bn, 'bengali-voice');
});

test('wake phrases: English and Bangla aliases are recognized', () => {
  for (const phrase of [
    'Oi', 'oi please', 'ওহে', 'Badboy', 'ব্যাডবয়', 'JARVIS', 'জারভিস',
    'Oi Badboy, ki khobor?', 'ওহে ব্যাডবয়', 'Jarvis, status',
  ]) {
    assert.equal(containsWakePhrase(phrase), true, phrase);
  }
});

test('wake phrases match whole tokens, not substrings inside other words', () => {
  for (const phrase of [
    'boiling water', 'pointless', 'badboys', 'jarvison', 'hello world',
  ]) {
    assert.equal(containsWakePhrase(phrase), false, phrase);
  }
});

test('voice errors map permission, recognition, network and service failures to Bangla guidance', () => {
  const cases: Array<[string, RegExp]> = [
    ['denied', /অনুমতি পাওয়া যায়নি/],
    ['permission_denied', /অনুমতি পাওয়া যায়নি/],
    ['no-speech', /কথা শোনা যায়নি/],
    ['network', /ইন্টারনেট সংযোগ/],
    ['server', /ভয়েস রিকগনিশন সার্ভারে সংযোগ/],
    ['service-not-allowed', /অন্য ভাষা বেছে নিন/],
    ['language-not-supported', /অন্য ভাষা বেছে নিন/],
    ['busy', /Speech Recognition সার্ভিস ব্যস্ত|ভয়েস সার্ভিস ব্যস্ত/],
    ['client', /Speech Recognition সার্ভিস চালু হতে পারেনি/],
    ['audio-capture', /মাইক্রোফোন ডিভাইসটি পাওয়া যায়নি/],
    ['unsupported', /সমর্থিত নয়/],
    ['recognition-service-not-available', /Speech Services by Google/],
    ['start_failed', /Android-এর Speech Recognition চালু হয়নি/],
    ['unknown_error_code', /ভয়েস ইনপুটে সমস্যা হয়েছে/],
    ['network', /Error code: network/],
  ];
  for (const [error, expected] of cases) {
    assert.match(getVoiceErrorMessage(error), expected, error);
  }
});

test('Android continuous SpeechRecognizer mode is gated to API 33+, with serialized fallback on older releases', () => {
  assert.equal(supportsNativeContinuousRecognition('android', 32), false);
  assert.equal(supportsNativeContinuousRecognition('android', 33), true);
  assert.equal(supportsNativeContinuousRecognition('android', 34), true);
  assert.equal(supportsNativeContinuousRecognition('ios', 17), true);
  assert.equal(supportsNativeContinuousRecognition('web', undefined), true);
  assert.equal(supportsNativeContinuousRecognition('android', 'unknown'), false);
});

test('continuous recognizer restarts only while a live session is active and not cancelled', () => {
  assert.equal(shouldRestartContinuousRecognition(true, false, false), true);
  assert.equal(shouldRestartContinuousRecognition(false, false, false), false);
  assert.equal(shouldRestartContinuousRecognition(true, true, false), false);
  assert.equal(shouldRestartContinuousRecognition(true, false, true), false);
});

test('availability checks return booleans without throwing in the test runtime', () => {
  assert.equal(typeof isDictationAvailable(), 'boolean');
  assert.equal(typeof isReadAloudAvailable(), 'boolean');
});

test('voice language catalogue includes Bengali and English plus international locales', () => {
  assert.ok(VOICE_LANGUAGES.length >= 50);
  assert.equal(VOICE_LANGUAGES[0].code, 'bn-BD');
  assert.ok(VOICE_LANGUAGES.some((language) => language.code === 'en-US'));
  assert.ok(VOICE_LANGUAGES.some((language) => language.code === 'hi-IN'));
  assert.equal(getVoiceLanguageLabel('bn-BD'), 'বাংলা (বাংলাদেশ)');
  assert.equal(getNextVoiceLanguage('bn-BD'), 'bn-IN');
  assert.equal(getNextVoiceLanguage('unknown-locale'), 'bn-BD');
  assert.equal(toggleQuickVoiceLanguage('bn-BD'), 'en-US');
  assert.equal(toggleQuickVoiceLanguage('bn-IN'), 'en-US');
  assert.equal(toggleQuickVoiceLanguage('en-US'), 'bn-BD');
  assert.equal(toggleQuickVoiceLanguage('es-ES'), 'bn-BD');
});

test('Bangla detection uses the Bangla Unicode block [\u0980-\u09FF]', () => {
  // Bangla letters, vowel signs, digits inside the block
  assert.equal(containsBanglaText('আমি'), true);
  assert.equal(containsBanglaText('বাংলা'), true);
  assert.equal(containsBanglaText('\u0980'), true, 'first code point of Bangla block');
  assert.equal(containsBanglaText('\u09FF'), true, 'last code point of Bangla block');
  assert.equal(containsBanglaText('\u0985\u09BE'), true);
  assert.equal(containsBanglaText('০১২৩'), true, 'Bangla digits are inside the block');
  // Outside the block: English, ASCII digits, other scripts, empty text
  assert.equal(containsBanglaText('Hello world'), false);
  assert.equal(containsBanglaText('123 !?'), false);
  assert.equal(containsBanglaText('\u097F'), false, 'just before the Bangla block');
  assert.equal(containsBanglaText('\u0A00'), false, 'just after the Bangla block');
  assert.equal(containsBanglaText('नमस्ते'), false, 'Devanagari is not Bangla');
  assert.equal(containsBanglaText(''), false);
});

test('automatic voice selection: Bangla text → bn-BD, otherwise → en-US, ignoring defaults', () => {
  assert.equal(detectSpeechVoiceLanguage('আমি বাংলায় কথা বলছি'), 'bn-BD');
  assert.equal(detectSpeechVoiceLanguage('হ্যালো Badboy'), 'bn-BD', 'any Bangla character selects Bangla voice');
  assert.equal(detectSpeechVoiceLanguage('Hello, how are you?'), 'en-US');
  assert.equal(detectSpeechVoiceLanguage('12345 !@#$%'), 'en-US');
  assert.equal(detectSpeechVoiceLanguage('Hello বিশ্ব'), 'bn-BD', 'mixed text with Bangla selects Bangla voice');
  assert.equal(detectSpeechVoiceLanguage(''), 'en-US');
});

test('TTS honors every selected language while keeping Bangla/English auto-detection', () => {
  assert.equal(resolveSpeechVoiceLanguage('আমি বাংলায় কথা বলছি', 'bn-IN'), 'bn-IN');
  assert.equal(resolveSpeechVoiceLanguage('আমি বাংলায় কথা বলছি', 'bn'), 'bn-BD');
  assert.equal(resolveSpeechVoiceLanguage('আমি বাংলায় কথা বলছি', 'en-US'), 'bn-BD');
  assert.equal(resolveSpeechVoiceLanguage('I am fine', 'bn-BD'), 'en-US');
  assert.equal(resolveSpeechVoiceLanguage('I am fine', 'en-GB'), 'en-GB');
  assert.equal(resolveSpeechVoiceLanguage('मैं ठीक हूँ', 'hi-IN'), 'hi-IN');
  assert.equal(resolveSpeechVoiceLanguage('Je vais bien', 'fr-FR'), 'fr-FR');
  assert.equal(resolveSpeechVoiceLanguage('أنا بخير', 'ar_SA'), 'ar-SA');
  assert.equal(resolveSpeechVoiceLanguage('I am fine', 'zu-ZA'), 'zu-ZA');
  assert.equal(resolveSpeechVoiceLanguage('Hello', ''), 'en-US');
  // A stray Bangla quotation inside a non-Bangla reply must not switch the voice.
  assert.equal(resolveSpeechVoiceLanguage('Bonjour, "আমি" signifie « je »', 'fr-FR'), 'fr-FR');
  assert.equal(resolveSpeechVoiceLanguage('नमस्ते, "আমি" का अर्थ « मैं » है', 'hi-IN'), 'hi-IN');
  assert.equal(resolveSpeechVoiceLanguage('مرحبا، "আমি" تعني « أنا »', 'ar-SA'), 'ar-SA');
});

test('TTS is stopped whenever the mobile app leaves the foreground', () => {
  assert.equal(shouldStopSpeechWhenAppLeavesForeground('active'), false);
  assert.equal(shouldStopSpeechWhenAppLeavesForeground('inactive'), true);
  assert.equal(shouldStopSpeechWhenAppLeavesForeground('background'), true);
  assert.equal(shouldStopSpeechWhenAppLeavesForeground('unknown'), true);
});

test('speech playback watchdog scales with reply length and stays bounded', () => {
  assert.equal(getSpeechPlaybackTimeoutMs(0), 45_000);
  assert.equal(getSpeechPlaybackTimeoutMs(100), 45_000);
  assert.equal(getSpeechPlaybackTimeoutMs(1_000), 100_000);
  assert.equal(getSpeechPlaybackTimeoutMs(4_000), 240_000);
  assert.equal(getSpeechPlaybackTimeoutMs(Number.NaN), 45_000);
});


test('voice activity meter rejects silence, missing values and invalid samples', () => {
  assert.equal(isVoiceActivityFrame(-44.9), true);
  assert.equal(isVoiceActivityFrame(-45), false);
  assert.equal(isVoiceActivityFrame(-60), false);
  assert.equal(isVoiceActivityFrame(null), false);
  assert.equal(isVoiceActivityFrame(undefined), false);
  assert.equal(isVoiceActivityFrame(Number.NaN), false);
  assert.equal(isVoiceActivityFrame(Number.POSITIVE_INFINITY), false);
});

test('voice activity window requires consecutive above-threshold frames and resets on silence', () => {
  const first = updateVoiceActivityWindow(-30, 1000, 0, 0);
  assert.deepEqual(first, { frameCount: 1, startedAt: 1000, confirmed: false });
  const second = updateVoiceActivityWindow(-31, 1250, first.frameCount, first.startedAt);
  assert.deepEqual(second, { frameCount: 2, startedAt: 1000, confirmed: false });
  const silence = updateVoiceActivityWindow(-60, 1500, second.frameCount, second.startedAt);
  assert.deepEqual(silence, { frameCount: 0, startedAt: 0, confirmed: false });
  const afterGap = updateVoiceActivityWindow(-32, 1750, silence.frameCount, silence.startedAt);
  assert.deepEqual(afterGap, { frameCount: 1, startedAt: 1750, confirmed: false });
  const afterSecond = updateVoiceActivityWindow(-32, 2000, afterGap.frameCount, afterGap.startedAt);
  const confirmed = updateVoiceActivityWindow(-32, 2250, afterSecond.frameCount, afterSecond.startedAt);
  assert.deepEqual(confirmed, { frameCount: 3, startedAt: 1750, confirmed: true });
});

test('voice activity window restarts after stale or backwards timestamps', () => {
  assert.deepEqual(updateVoiceActivityWindow(-30, 3000, 2, 1000), {
    frameCount: 1, startedAt: 3000, confirmed: false,
  });
  assert.deepEqual(updateVoiceActivityWindow(-30, 900, 2, 1000), {
    frameCount: 1, startedAt: 900, confirmed: false,
  });
});

test('voice activity confirmation rejects single transient spikes and requires sustained recent frames', () => {
  assert.equal(VOICE_ACTIVITY_CONFIRMATION_FRAMES, 3);
  assert.equal(VOICE_ACTIVITY_CONFIRMATION_WINDOW_MS, 1200);
  assert.equal(shouldConfirmVoiceActivity(1, 250), false);
  assert.equal(shouldConfirmVoiceActivity(2, 500), false);
  assert.equal(shouldConfirmVoiceActivity(3, 750), true);
  assert.equal(shouldConfirmVoiceActivity(4, 1200), true);
  assert.equal(shouldConfirmVoiceActivity(3, 1201), false);
  assert.equal(shouldConfirmVoiceActivity(3, Number.NaN), false);
});

test('voice recording auto-stop requires speech followed by sustained silence', () => {
  const lastSpeechAt = 10000;
  assert.equal(shouldStopVoiceRecordingForSilence(-60, false, lastSpeechAt, 20000), false);
  assert.equal(shouldStopVoiceRecordingForSilence(-30, true, lastSpeechAt, 20000), false);
  assert.equal(shouldStopVoiceRecordingForSilence(-60, true, lastSpeechAt, lastSpeechAt + VOICE_SILENCE_DURATION_MS - 1), false);
  assert.equal(shouldStopVoiceRecordingForSilence(-60, true, lastSpeechAt, lastSpeechAt + VOICE_SILENCE_DURATION_MS), true);
  assert.equal(shouldStopVoiceRecordingForSilence(undefined, true, lastSpeechAt, 20000), false);
});

test('voice recording finalizes only after an active recorder stops at its hard duration limit', () => {
  assert.equal(shouldFinalizeStoppedVoiceRecording(false, false, false, 100), false);
  assert.equal(shouldFinalizeStoppedVoiceRecording(true, true, false, 100), false);
  assert.equal(shouldFinalizeStoppedVoiceRecording(true, false, true, 100), false);
  assert.equal(shouldFinalizeStoppedVoiceRecording(true, false, false, 0), false);
  assert.equal(shouldFinalizeStoppedVoiceRecording(true, false, false, 100), true);
});

test('voice recorder lifecycle finalizes once after an observed recording stops', () => {
  const activity = { current: 0 };
  let finalized = 0;
  assert.equal(updateVoiceRecordingLifecycle(false, true, false, false, activity, 100, () => finalized++), false);
  assert.equal(finalized, 0);
  assert.equal(updateVoiceRecordingLifecycle(false, true, false, true, activity, 200, () => finalized++), true);
  assert.equal(activity.current, 200);
  assert.equal(updateVoiceRecordingLifecycle(false, true, false, false, activity, 300, () => finalized++), false);
  assert.equal(activity.current, 200);
  assert.equal(finalized, 1);
});

test('voice recorder lifecycle ignores web, idle, and in-flight states', () => {
  const activity = { current: 0 };
  let finalized = 0;
  assert.equal(updateVoiceRecordingLifecycle(true, true, false, false, activity, 100, () => finalized++), false);
  assert.equal(updateVoiceRecordingLifecycle(false, false, false, true, activity, 100, () => finalized++), false);
  assert.equal(updateVoiceRecordingLifecycle(false, true, true, false, activity, 100, () => finalized++), false);
  assert.equal(finalized, 0);
});

test('dictation reports unsupported when no browser recognizer or native provider is available', () => {
  const originalWindow = globalThis.window;
  Reflect.deleteProperty(globalThis, 'window');
  const errors: string[] = [];
  let done = 0;
  try {
    const cancel = dictateOnce({
      onTranscript: () => assert.fail('unsupported dictation must not emit a transcript'),
      onError: (error) => errors.push(error ?? ''),
      onDone: () => { done += 1; },
    });
    assert.deepEqual(errors, ['unsupported']);
    assert.equal(done, 1);
    cancel();
    assert.equal(done, 1, 'completion callback is emitted exactly once');
  } finally {
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    }
  }
});

test('permission and installed-voice helpers return safe fallbacks in a headless runtime', async () => {
  assert.equal(await checkMicrophonePermission(), 'unsupported');
  assert.deepEqual(await getAvailableSpeechVoices(), []);
});

test('Web Speech API streams interim/final transcripts, detects Hey Badboy and finishes once', () => {
  const originalWindow = globalThis.window;
  let instance: any;
  class FakeRecognition {
    lang = '';
    interimResults = false;
    maxAlternatives = 0;
    onresult: any = null;
    onerror: any = null;
    onend: any = null;
    onstart: any = null;
    started = false;
    stopped = false;
    aborted = false;
    start() { this.started = true; }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
    constructor() { instance = this; }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true,
    value: { SpeechRecognition: FakeRecognition, isSecureContext: true },
  });
  const transcripts: Array<[string, boolean]> = [];
  const confidences: Array<number | null> = [];
  const errors: string[] = [];
  let wakeCount = 0;
  let doneCount = 0;
  try {
    const cancel = dictateOnce({
      lang: 'bn-BD',
      onTranscript: (text, final) => transcripts.push([text, final]),
      onConfidence: (confidence) => confidences.push(confidence),
      onWakeWordDetected: () => { wakeCount += 1; },
      onError: (error) => errors.push(error ?? ''),
      onDone: () => { doneCount += 1; },
    });
    assert.equal(instance.started, true);
    assert.equal(instance.lang, 'bn-BD');
    instance.onresult({
      resultIndex: 0,
      results: [{ isFinal: false, length: 1, 0: { transcript: 'Hey Badboy', confidence: 0.61 } }],
    });
    instance.onresult({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: 'Hey Badboy, কেমন আছো?', confidence: 0.93 } }],
    });
    assert.deepEqual(transcripts, [
      ['Hey Badboy', false],
      ['Hey Badboy, কেমন আছো?', true],
    ]);
    assert.equal(wakeCount, 2);
    assert.deepEqual(confidences, [0.61, 0.93]);
    assert.equal(instance.stopped, true);
    assert.equal(doneCount, 1);
    instance.onend();
    cancel();
    assert.equal(doneCount, 1);
    assert.equal(instance.aborted, true);
    assert.deepEqual(errors, []);
  } finally {
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('Web Speech API suppresses benign post-transcript silence and reports real errors', () => {
  const originalWindow = globalThis.window;
  let instance: any;
  class FakeRecognition {
    lang = '';
    interimResults = false;
    maxAlternatives = 0;
    onresult: any = null;
    onerror: any = null;
    onend: any = null;
    start() {}
    stop() {}
    abort() {}
    constructor() { instance = this; }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true,
    value: { SpeechRecognition: FakeRecognition, isSecureContext: false },
  });
  try {
    const errors: string[] = [];
    let done = 0;
    dictateOnce({
      onTranscript: () => {},
      onError: (error) => errors.push(error ?? ''),
      onDone: () => { done += 1; },
    });
    instance.onresult({
      resultIndex: 0,
      results: [{ isFinal: false, length: 1, 0: { transcript: 'hello' } }],
    });
    instance.onerror({ error: 'no-speech' });
    assert.deepEqual(errors, []);
    assert.equal(done, 1);

    let secondInstance: any;
    class ErrorRecognition extends FakeRecognition {
      constructor() { super(); secondInstance = this; }
    }
    (globalThis as any).window.SpeechRecognition = ErrorRecognition;
    const secondErrors: string[] = [];
    let secondDone = 0;
    dictateOnce({
      onTranscript: () => {},
      onError: (error) => secondErrors.push(error ?? ''),
      onDone: () => { secondDone += 1; },
    });
    secondInstance.onerror({ error: 'network' });
    assert.deepEqual(secondErrors, ['network']);
    assert.equal(secondDone, 1);
  } finally {
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('Web Speech API startup exceptions are converted to start_failed and completion', () => {
  const originalWindow = globalThis.window;
  class BrokenRecognition {
    lang = '';
    interimResults = false;
    maxAlternatives = 0;
    onresult: any = null;
    onerror: any = null;
    onend: any = null;
    start() { throw new Error('recognizer startup failed'); }
    stop() {}
    abort() {}
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true,
    value: { SpeechRecognition: BrokenRecognition, isSecureContext: true },
  });
  try {
    const errors: string[] = [];
    let done = 0;
    dictateOnce({
      onTranscript: () => {},
      onError: (error) => errors.push(error ?? ''),
      onDone: () => { done += 1; },
    });
    assert.deepEqual(errors, ['start_failed']);
    assert.equal(done, 1);
  } finally {
    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('native speech recognizer start wrapper catches synchronous throws and async rejections', async () => {
  const { invokeSpeechRecognitionStart } = await import('./voice.ts');
  await assert.doesNotReject(invokeSpeechRecognitionStart(() => undefined));
  const syncFailure = new Error('native start threw');
  await assert.rejects(invokeSpeechRecognitionStart(() => { throw syncFailure; }), syncFailure);
  const asyncFailure = new Error('native start rejected');
  await assert.rejects(invokeSpeechRecognitionStart(() => Promise.reject(asyncFailure)), asyncFailure);
});

test('Android language switching supports every installed language on API 34+', () => {
  assert.equal(getAndroidSpeechLanguageSwitchOptions('android', 33, 'bn-BD', ['bn-BD', 'en-US']), null);
  assert.equal(getAndroidSpeechLanguageSwitchOptions('ios', 34, 'bn-BD', ['bn-BD', 'en-US']), null);
  assert.equal(getAndroidSpeechLanguageSwitchOptions('android', 34, 'bn-BD', ['bn-BD']), null);
  assert.equal(getAndroidSpeechLanguageSwitchOptions('android', 34, 'es-ES', ['bn-BD', 'en-US']), null);
  assert.deepEqual(
    getAndroidSpeechLanguageSwitchOptions('android', 34, 'bn-BD', ['bn-BD', 'en-US', 'fr-FR']),
    {
      androidRecognitionServicePackage: 'com.google.android.as',
      androidIntentOptions: {
        EXTRA_ENABLE_LANGUAGE_DETECTION: true,
        EXTRA_ENABLE_LANGUAGE_SWITCH: 'balanced',
        EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES: ['bn-BD', 'en-US', 'fr-FR'],
        EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES: ['bn-BD', 'en-US', 'fr-FR'],
      },
    },
  );
  assert.deepEqual(
    getAndroidSpeechLanguageSwitchOptions('android', 34, 'hi-IN', ['hi_IN', 'en_US']),
    {
      androidRecognitionServicePackage: 'com.google.android.as',
      androidIntentOptions: {
        EXTRA_ENABLE_LANGUAGE_DETECTION: true,
        EXTRA_ENABLE_LANGUAGE_SWITCH: 'balanced',
        EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES: ['hi-IN', 'en-US'],
        EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES: ['hi-IN', 'en-US'],
      },
    },
  );
});

test('speech locales normalize legacy separators and match provider variants', () => {
  assert.equal(getAndroidApiLevel(34), 34);
  assert.equal(getAndroidApiLevel('33'), 33);
  assert.equal(getAndroidApiLevel('unknown'), null);
  assert.equal(getAndroidApiLevel(Number.NaN), null);
  assert.equal(normalizeSpeechLocale(' bn_bd '), 'bn-BD');
  assert.equal(normalizeSpeechLocale('zh_hant_hk'), 'zh-Hant-HK');
  assert.equal(normalizeSpeechLocale('es-419'), 'es-419');
  assert.equal(normalizeSpeechLocale(''), '');
  assert.equal(findCompatibleSpeechLocale('bn-BD', ['en-US', 'bn_BD']), 'bn-BD');
  assert.equal(findCompatibleSpeechLocale('bn-BD', ['en-US', 'bn-IN']), 'bn-IN');
  assert.equal(findCompatibleSpeechLocale('zh-Hant-TW', ['zh-Hans-CN', 'zh-Hant-HK']), 'zh-Hant-HK');
  assert.equal(findCompatibleSpeechLocale('fr-FR', ['fr-CA']), 'fr-CA');
  assert.equal(findCompatibleSpeechLocale('ta-IN', ['en-US', 'hi-IN']), null);
});

test('Android speech providers keep the system default and add Google/Samsung fallbacks', () => {
  assert.deepEqual(getAndroidSpeechRecognitionServiceCandidates([]), [undefined]);
  assert.deepEqual(
    getAndroidSpeechRecognitionServiceCandidates([
      'com.samsung.android.bixby.agent',
      'com.google.android.tts',
      'com.google.android.as',
      'com.google.android.googlequicksearchbox',
    ]),
    [
      undefined,
      'com.google.android.as',
      'com.google.android.googlequicksearchbox',
      'com.google.android.tts',
      'com.samsung.android.bixby.agent',
    ],
  );
});

test('Android 7-12 speech plans use the selected language without locale gating', () => {
  const plans = buildAndroidSpeechRecognitionPlans({
    platformOS: 'android',
    platformVersion: 30,
    selectedLanguage: 'bn-BD',
    services: [{ packageName: undefined, supportedLocales: [], installedLocales: null }],
  });
  assert.deepEqual(plans, [{ language: 'bn-BD', languageSwitchOptions: null }]);
});

test('Android speech plans never reject a locale when provider lists are incomplete', () => {
  const plans = buildAndroidSpeechRecognitionPlans({
    platformOS: 'android',
    platformVersion: 34,
    selectedLanguage: 'ta-IN',
    services: [
      { packageName: undefined, supportedLocales: ['fr-FR', 'en-US'], installedLocales: [] },
      { packageName: 'com.google.android.as', supportedLocales: null, installedLocales: null },
    ],
  });
  assert.ok(plans.length >= 1);
  const defaultPlan = plans.find((plan) => plan.servicePackage === undefined);
  assert.deepEqual(defaultPlan, { language: 'ta-IN', languageSwitchOptions: null });
});

test('Android speech plans prefer a supported same-language variant over an unsupported exact match', () => {
  const plans = buildAndroidSpeechRecognitionPlans({
    platformOS: 'android',
    platformVersion: 33,
    selectedLanguage: 'bn-BD',
    services: [
      { packageName: undefined, supportedLocales: ['bn_BD', 'en_US'], installedLocales: [] },
      { packageName: 'com.google.android.as', supportedLocales: ['en-US'], installedLocales: ['en-US'] },
    ],
  });
  assert.deepEqual(plans[0], { language: 'bn-BD', languageSwitchOptions: null });
  assert.equal(plans[0].servicePackage, undefined);
});

test('Android speech plans keep the system default first and add a supporting provider as fallback', () => {
  const plans = buildAndroidSpeechRecognitionPlans({
    platformOS: 'android',
    platformVersion: 33,
    selectedLanguage: 'hi-IN',
    services: [
      { packageName: undefined, supportedLocales: ['en-US', 'bn-BD'], installedLocales: [] },
      { packageName: 'com.google.android.as', supportedLocales: ['hi-IN', 'en-US'], installedLocales: ['hi-IN'] },
    ],
  });
  assert.equal(plans[0].servicePackage, undefined);
  assert.equal(plans[0].language, 'hi-IN');
  assert.ok(plans.some((plan) => plan.servicePackage === 'com.google.android.as' && plan.language === 'hi-IN'));
});

test('Android 14 speech plans switch between every installed language, not only Bangla/English', () => {
  const plans = buildAndroidSpeechRecognitionPlans({
    platformOS: 'android',
    platformVersion: 34,
    selectedLanguage: 'hi-IN',
    services: [
      { packageName: undefined, supportedLocales: ['hi-IN'], installedLocales: [] },
      { packageName: 'com.google.android.as', supportedLocales: ['hi-IN', 'en-US'], installedLocales: ['hi-IN', 'en-US'] },
    ],
  });
  assert.equal(plans[0].servicePackage, 'com.google.android.as');
  assert.equal(plans[0].language, 'hi-IN');
  assert.deepEqual(
    plans[0].languageSwitchOptions?.androidIntentOptions.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES,
    ['hi-IN', 'en-US'],
  );
});

test('native Android dictation is used for Bangla/English and server transcription handles other languages', () => {
  assert.equal(shouldUseNativeAndroidDictation('android', 'bn-BD', true), true);
  assert.equal(shouldUseNativeAndroidDictation('android', 'bn-IN', true), true);
  assert.equal(shouldUseNativeAndroidDictation('android', 'en-US', true), true);
  assert.equal(shouldUseNativeAndroidDictation('android', 'hi-IN', true), false);
  assert.equal(shouldUseNativeAndroidDictation('android', 'fr-FR', true), false);
  assert.equal(shouldUseNativeAndroidDictation('android', 'bn-BD', false), false);
  assert.equal(shouldUseNativeAndroidDictation('ios', 'bn-BD', true), false);
});

test('locale/service native errors fall back to recorded cloud transcription while generic errors do not', () => {
  for (const errorType of [
    'language-not-supported',
    'service-not-allowed',
    'start_failed',
    'recognition-service-not-available',
    'service-not-available',
  ]) {
    assert.equal(shouldFallbackToRecordedDictation(errorType), true, errorType);
  }
  // Generic transport/microphone errors must not reopen the recorder.
  for (const errorType of ['client', 'speech_error', 'network', 'speech_timeout', 'no_match', 'unsupported']) {
    assert.equal(shouldFallbackToRecordedDictation(errorType), false, errorType);
  }
  assert.equal(shouldFallbackToRecordedDictation('permission-denied'), false);
  assert.equal(shouldFallbackToRecordedDictation('no-speech'), false);
  assert.equal(shouldFallbackToRecordedDictation('aborted'), false);
  assert.equal(shouldFallbackToRecordedDictation(undefined), false);
});

test('microphone silence is reported as no-speech instead of reopening recorded fallback', () => {
  assert.equal(NATIVE_SILENCE_TIMEOUT_ERROR, 'no-speech');
  assert.equal(shouldFallbackToRecordedDictation(NATIVE_SILENCE_TIMEOUT_ERROR), false);
});

test('Badboy voice catalog groups female and male presets per language group', async () => {
  const voice = await import('./voice');
  const bn = voice.badboyVoicePresetsForLanguage('bn-BD');
  assert.deepEqual(bn.female.map((p) => p.edgeVoice), ['bn-BD-NabanitaNeural', 'bn-IN-AnanyaNeural']);
  assert.deepEqual(bn.male.map((p) => p.edgeVoice), ['bn-BD-PradeepNeural', 'bn-IN-BashkarNeural']);
  const en = voice.badboyVoicePresetsForLanguage('en-US');
  assert.equal(en.female.length, 3);
  assert.equal(en.male.length, 3);
  assert.equal(voice.standardBadboyVoiceForLanguage('bn-BD')?.id, 'edge:bn-BD-NabanitaNeural');
  assert.equal(voice.standardBadboyVoiceForLanguage('en-GB')?.id, 'edge:en-US-AriaNeural');
  assert.equal(voice.standardBadboyVoiceForLanguage('xx-YY'), null);
  assert.equal(voice.cloudEdgeVoiceFromIdentifier('edge:bn-BD-NabanitaNeural'), 'bn-BD-NabanitaNeural');
  assert.equal(voice.cloudEdgeVoiceFromIdentifier('bn-BD-NabanitaNeural'), null);
  assert.equal(voice.cloudEdgeVoiceFromIdentifier('edge:../../etc/passwd'), null);
  assert.equal(voice.cloudEdgeVoiceFromIdentifier(null), null);
  assert.equal(voice.isBadboyVoiceIdentifier('edge:en-US-AriaNeural'), true);
  assert.equal(voice.isBadboyVoiceIdentifier('en-US-AriaNeural'), false);
  // Every preset id round-trips through the identifier parser.
  for (const preset of voice.BADBOY_VOICE_CATALOG) {
    assert.equal(voice.cloudEdgeVoiceFromIdentifier(preset.id), preset.edgeVoice);
  }
});
