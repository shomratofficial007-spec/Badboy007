import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const listeners = new Map<string, (event: any) => void>();
const calls: Array<{ name: string; value?: any }> = [];
let supportedLocales: string[] = ['en-US', 'bn'];
let installedLocales: string[] = [];
let localesByPackage: Record<string, { locales: string[]; installedLocales?: string[] }> = {};
let localeErrorsByPackage: Record<string, Error> = {};
let platformVersion: number | string = 34;
let availableServices: string[] = [
  'com.google.android.as',
  'com.google.android.googlequicksearchbox',
  'com.google.android.tts',
];
let defaultServicePackage = 'com.google.android.tts';
let permissionGranted = true;
let permissionCheckCount = 0;
let permissionRequestCount = 0;
let localeError: Error | null = null;
let permissionError: Error | null = null;
let voiceError: Error | null = null;
let nativeTtsOptions: any = null;
let nativeTtsText = '';
let nativeStopCount = 0;
let stopEmitsError = false;
let abortEmitsError = false;
let hangStart = false;
const wakePlaybackCalls: boolean[] = [];

const nativeModule = {
  isRecognitionAvailable: () => true,
  getPermissionsAsync: async () => {
    permissionCheckCount += 1;
    if (permissionError) throw permissionError;
    return { granted: permissionGranted, status: permissionGranted ? 'granted' : 'denied' };
  },
  getSupportedLocales: async (options?: { androidRecognitionServicePackage?: string }) => {
    const packageName = options?.androidRecognitionServicePackage;
    if (packageName && localeErrorsByPackage[packageName]) throw localeErrorsByPackage[packageName];
    if (localeError) throw localeError;
    if (packageName && localesByPackage[packageName]) return localesByPackage[packageName];
    return { locales: supportedLocales, installedLocales };
  },
  getSpeechRecognitionServices: () => availableServices,
  getDefaultRecognitionService: () => ({ packageName: defaultServicePackage }),
  requestPermissionsAsync: async () => {
    permissionRequestCount += 1;
    return { granted: permissionGranted, status: permissionGranted ? 'granted' : 'denied' };
  },
  addListener: (event: string, listener: (payload: any) => void) => {
    listeners.set(event, listener);
    calls.push({ name: 'addListener', value: event });
    return { remove: () => { calls.push({ name: 'removeListener', value: event }); listeners.delete(event); } };
  },
  start: (options: unknown) => {
    calls.push({ name: 'start', value: options });
    return hangStart ? new Promise<void>(() => {}) : undefined;
  },
  stop: () => {
    calls.push({ name: 'stop' });
    if (stopEmitsError) listeners.get('error')?.({ error: 'client' });
  },
  abort: () => {
    calls.push({ name: 'abort' });
    if (abortEmitsError) listeners.get('error')?.({ error: 'client' });
  },
  getAvailableVoicesAsync: async () => {
    if (voiceError) throw voiceError;
    return [
      { identifier: 'voice-b', name: 'Beta', language: 'bn-BD' },
      { identifier: 'voice-a', name: '', language: 'bn-IN' },
      { identifier: 'invalid', name: 'Invalid', language: 12 },
    ];
  },
};
mock.module('react-native', {
  namedExports: {
    Platform: {
      OS: 'android',
      get Version() { return platformVersion; },
    },
  },
});
mock.module('expo-speech-recognition', {
  namedExports: { ExpoSpeechRecognitionModule: nativeModule },
});
mock.module('expo-speech', {
  namedExports: {
    getAvailableVoicesAsync: nativeModule.getAvailableVoicesAsync,
    speak: (text: string, options: any) => { nativeTtsText = text; nativeTtsOptions = options; },
    stop: () => { nativeStopCount += 1; },
  },
});
mock.module('expo-modules-core', {
  namedExports: {
    requireNativeModule: (name: string) => {
      if (name !== 'BadboyWakeWord') throw new Error(`Unexpected native module: ${name}`);
      return {
        isSupported: () => true,
        setPlaybackActive: (active: boolean) => { wakePlaybackCalls.push(active); },
      };
    },
  },
});
mock.module('./api', {
  namedExports: {
    requestSpeech: async () => { throw new Error('No verified cloud TTS voice for this locale.'); },
  },
});
const voicePromise = import('./voice');

function reset() {
  listeners.clear();
  calls.length = 0;
  supportedLocales = ['en-US', 'bn'];
  installedLocales = [];
  localesByPackage = {};
  localeErrorsByPackage = {};
  platformVersion = 34;
  availableServices = [
    'com.google.android.as',
    'com.google.android.googlequicksearchbox',
    'com.google.android.tts',
  ];
  defaultServicePackage = 'com.google.android.tts';
  permissionGranted = true;
  permissionCheckCount = 0;
  permissionRequestCount = 0;
  localeError = null;
  permissionError = null;
  voiceError = null;
  nativeTtsOptions = null;
  nativeTtsText = '';
  nativeStopCount = 0;
  stopEmitsError = false;
  abortEmitsError = false;
  hangStart = false;
  wakePlaybackCalls.length = 0;
}
function startCalls() {
  return calls.filter((call) => call.name === 'start');
}
async function waitForStart(count: number) {
  for (let attempt = 0; attempt < 50 && startCalls().length < count; attempt += 1) {
    await flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  return startCalls().length;
}
async function flush() {
  await Promise.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

test('native Android dictation reuses an existing permission grant without opening the permission dialog', async () => {
  reset();
  const voice = await voicePromise;
  assert.equal(voice.isDictationAvailable(), true);
  assert.equal(await voice.checkMicrophonePermission(), 'granted');
  permissionCheckCount = 0;
  const transcripts: Array<[string, boolean]> = [];
  const errors: string[] = [];
  let done = 0;
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: (text, final) => transcripts.push([text, final]),
    onError: (error) => errors.push(error ?? ''),
    onDone: () => { done += 1; },
  });
  await waitForStart(1);
  assert.equal(permissionCheckCount, 1);
  assert.equal(permissionRequestCount, 0);
  assert.deepEqual(calls.find((call) => call.name === 'start')?.value, {
    lang: 'bn',
    interimResults: true,
    continuous: false,
    maxAlternatives: 5,
  });
  listeners.get('result')?.({
    results: [
      { transcript: 'তুমি সন্ধ্যায় আছো?', confidence: 0.42 },
      { transcript: 'তুমি কেমন আছো?', confidence: 0.91 },
      { transcript: 'তুমি কোথায় আছো?', confidence: 0.67 },
    ],
    isFinal: true,
  });
  assert.deepEqual(transcripts, [['তুমি কেমন আছো?', true]]);
  assert.equal(done, 1);
  assert.deepEqual(errors, []);
  cancel();
  assert.ok(calls.some((call) => call.name === 'removeListener'));
});

test('native dictation attempts the selected locale even when the provider list omits it, and denies permission safely', async () => {
  reset();
  const voice = await voicePromise;
  supportedLocales = ['fr-FR'];
  const localeErrors: string[] = [];
  let localeDone = 0;
  const cancelUnsupported = voice.dictateOnce({
    lang: 'bn-BD', onTranscript: () => {},
    onError: (error) => localeErrors.push(error ?? ''),
    onDone: () => { localeDone += 1; },
  });
  await waitForStart(1);
  // The provider's support list is a hint, not a gate. The real recognizer gets
  // a chance to use the selected locale before any error is shown.
  assert.equal(startCalls()[0]?.value?.lang, 'bn-BD');
  assert.deepEqual(localeErrors, []);
  cancelUnsupported();
  assert.equal(localeDone, 1);

  reset();
  supportedLocales = ['bn_BD', 'en_US'];
  const cancelUnderscore = voice.dictateOnce({ lang: 'bn-BD', onTranscript: () => {} });
  await waitForStart(1);
  assert.equal(startCalls()[0]?.value?.lang, 'bn-BD');
  cancelUnderscore();

  reset();
  permissionGranted = false;
  const permissionErrors: string[] = [];
  let permissionDone = 0;
  voice.dictateOnce({
    lang: 'bn-BD', onTranscript: () => {},
    onError: (error) => permissionErrors.push(error ?? ''),
    onDone: () => { permissionDone += 1; },
  });
  await flush();
  assert.equal(permissionCheckCount, 1);
  assert.equal(permissionRequestCount, 1);
  assert.deepEqual(permissionErrors, ['permission-denied']);
  assert.equal(permissionDone, 1);
  assert.equal(calls.some((call) => call.name === 'start'), false);
});

test('native dictation falls back to the permission request when the permission check fails', async () => {
  reset();
  const voice = await voicePromise;
  permissionError = new Error('permission check unavailable');
  const errors: string[] = [];
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: () => {},
    onError: (error) => errors.push(error ?? ''),
  });
  await waitForStart(1);
  assert.equal(permissionCheckCount, 1);
  assert.equal(permissionRequestCount, 1);
  assert.deepEqual(errors, []);
  assert.equal(startCalls().length, 1);
  cancel();
});

test('native locale and permission provider failures fall back or report unsupported status', async () => {
  reset();
  const voice = await voicePromise;
  localeError = new Error('locale API missing');
  const errors: string[] = [];
  const cancel = voice.dictateOnce({ lang: 'bn-BD', onTranscript: () => {}, onError: (error) => errors.push(error ?? '') });
  await waitForStart(1);
  assert.ok(startCalls().length > 0);
  assert.deepEqual(errors, []);
  cancel();

  permissionError = new Error('permission provider missing');
  assert.equal(await voice.checkMicrophonePermission(), 'unsupported');
});

test('native dictation retries the next Android provider before surfacing a language error', async () => {
  reset();
  const voice = await voicePromise;
  supportedLocales = ['en-US', 'bn'];
  localesByPackage['com.google.android.as'] = { locales: ['bn-BD'], installedLocales: [] };
  const transcripts: Array<[string, boolean]> = [];
  const errors: string[] = [];
  let done = 0;
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: (text, final) => transcripts.push([text, final]),
    onError: (error) => errors.push(error ?? ''),
    onDone: () => { done += 1; },
  });
  await waitForStart(1);
  assert.equal(startCalls()[0]?.value?.lang, 'bn');
  assert.equal(startCalls()[0]?.value?.androidRecognitionServicePackage, undefined);

  listeners.get('error')?.({ error: 'language-not-supported' });
  await waitForStart(2);
  const retry = startCalls()[1]?.value;
  assert.equal(retry?.androidRecognitionServicePackage, 'com.google.android.as');
  assert.equal(retry?.lang, 'bn-BD');
  assert.deepEqual(errors, []);
  assert.equal(done, 0);

  listeners.get('result')?.({
    results: [{ transcript: 'হ্যালো Badboy', confidence: 0.9 }],
    isFinal: true,
  });
  assert.deepEqual(transcripts, [['হ্যালো Badboy', true]]);
  assert.deepEqual(errors, []);
  assert.equal(done, 1);
  cancel();
});

test('a late end/error from the abandoned provider cannot finish the retried attempt', async () => {
  reset();
  const voice = await voicePromise;
  supportedLocales = ['en-US', 'bn'];
  localesByPackage['com.google.android.as'] = { locales: ['bn-BD'], installedLocales: [] };
  const errors: string[] = [];
  let done = 0;
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: () => {},
    onError: (error) => errors.push(error ?? ''),
    onDone: () => { done += 1; },
  });
  await waitForStart(1);
  // Snapshot the old recognizer's listeners before the provider fallback
  // detaches them. Calling them mimics native events that were already queued
  // when the listener was removed.
  const abandonedEnd = listeners.get('end');
  const abandonedError = listeners.get('error');

  abandonedError?.({ error: 'language-not-supported' });
  await waitForStart(2);
  assert.equal(startCalls().length, 2);
  assert.equal(done, 0);

  abandonedEnd?.();
  abandonedError?.({ error: 'language-not-supported' });
  await flush();
  assert.deepEqual(errors, []);
  assert.equal(done, 0);
  assert.equal(startCalls().length, 2);

  listeners.get('result')?.({
    results: [{ transcript: 'নতুন চেষ্টা', confidence: 0.8 }],
    isFinal: true,
  });
  assert.deepEqual(errors, []);
  assert.equal(done, 1);
  cancel();
});

test('a final transcript detaches listeners before stop so a synchronous native error cannot fail the turn', async () => {
  reset();
  const voice = await voicePromise;
  stopEmitsError = true;
  const errors: string[] = [];
  let done = 0;
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: () => {},
    onError: (error) => errors.push(error ?? ''),
    onDone: () => { done += 1; },
  });
  await waitForStart(1);
  listeners.get('result')?.({
    results: [{ transcript: 'শেষ কথা', confidence: 0.9 }],
    isFinal: true,
  });
  assert.deepEqual(errors, []);
  assert.equal(done, 1);
  cancel();
});

test('cancelling detaches listeners before abort so a synchronous native error is ignored', async () => {
  reset();
  const voice = await voicePromise;
  abortEmitsError = true;
  const errors: string[] = [];
  let done = 0;
  const cancel = voice.dictateOnce({
    lang: 'bn-BD',
    onTranscript: () => {},
    onError: (error) => errors.push(error ?? ''),
    onDone: () => { done += 1; },
  });
  await waitForStart(1);
  cancel();
  assert.deepEqual(errors, []);
  assert.equal(done, 1);
});

test('post-start microphone silence is reported as no-speech instead of reopening recorded fallback', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      onTranscript: () => {},
      onError: (error) => events.push(`error:${error ?? ''}`),
      onDone: () => events.push('done'),
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    assert.equal(startCalls().length, 1);
    mock.timers.tick(15000);
    await flush();
    assert.deepEqual(events, ['done', 'error:no-speech']);
    cancel();
  } finally {
    mock.timers.reset();
  }
});

test('a recognizer start that never resolves is reported as a startup failure', async () => {
  reset();
  const voice = await voicePromise;
  hangStart = true;
  const events: string[] = [];
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      onTranscript: () => {},
      onError: (error) => events.push(`error:${error ?? ''}`),
      onDone: () => events.push('done'),
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    assert.equal(startCalls().length, 1);
    mock.timers.tick(15000);
    await flush();
    assert.deepEqual(events, ['done', 'error:start_failed']);
    cancel();
  } finally {
    mock.timers.reset();
  }
});

test('native Android 14 dictation enables language switching for installed Hindi and English', async () => {
  reset();
  const voice = await voicePromise;
  supportedLocales = ['hi-IN', 'en-US'];
  localesByPackage['com.google.android.as'] = {
    locales: ['hi-IN', 'en-US'],
    installedLocales: ['hi-IN', 'en-US'],
  };
  const cancel = voice.dictateOnce({ lang: 'hi-IN', onTranscript: () => {} });
  await waitForStart(1);
  const options = startCalls()[0]?.value;
  assert.equal(options?.lang, 'hi-IN');
  assert.equal(options?.androidRecognitionServicePackage, 'com.google.android.as');
  assert.deepEqual(options?.androidIntentOptions?.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, ['hi-IN', 'en-US']);
  assert.equal(options?.androidIntentOptions?.EXTRA_ENABLE_LANGUAGE_DETECTION, true);
  cancel();
});

test('native available voice catalogue filters invalid entries, fills names and sorts', async () => {
  reset();
  const voice = await voicePromise;
  assert.deepEqual(await voice.getAvailableSpeechVoices(), [
    { identifier: 'voice-b', name: 'Beta', language: 'bn-BD' },
    { identifier: 'voice-a', name: 'voice-a', language: 'bn-IN' },
  ]);
  voiceError = new Error('voice provider failed');
  assert.deepEqual(await voice.getAvailableSpeechVoices(), []);
});

test('native TTS honors the selected installed voice and reports playback lifecycle', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  assert.equal(voice.speak('  হ্যালো, Badboy?! #AI @user 100% & more...  ', 'bn-BD', {
    onStart: () => events.push('start'),
    onDone: () => events.push('done'),
    onError: () => events.push('error'),
  }, 'bn-installed-voice'), true);
  assert.equal(nativeTtsText, 'হ্যালো\nBadboy\nAI user 100 more');
  assert.equal(nativeTtsOptions.language, 'bn-BD');
  assert.equal(nativeTtsOptions.voice, 'bn-installed-voice');
  assert.equal(nativeTtsOptions.pitch, 1);
  assert.equal(nativeTtsOptions.rate, 1);
  nativeTtsOptions.onStart();
  nativeTtsOptions.onDone();
  assert.deepEqual(events, ['start', 'done']);
  assert.ok(nativeStopCount >= 1);
});

test('native TTS auto-selects Bangla/English by text but honors every other selected language', async () => {
  reset();
  const voice = await voicePromise;
  // Bangla text + requested en-US → bn-BD
  assert.equal(voice.speak('আমি ভালো আছি', 'en-US', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'bn-BD');

  reset();
  // English text + requested bn-BD default → en-US
  assert.equal(voice.speak('I am fine', 'bn-BD', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'en-US');

  reset();
  // Selected Bangla variant is preserved for Bangla replies.
  assert.equal(voice.speak('আমি ভালো আছি', 'bn-IN', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'bn-IN');

  reset();
  // English locale variants are preserved.
  assert.equal(voice.speak('I am fine', 'en-GB', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'en-GB');

  reset();
  // Non-Bangla/English selections must not be downgraded to the English voice.
  assert.equal(voice.speak('मैं ठीक हूँ', 'hi-IN', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'hi-IN');

  reset();
  assert.equal(voice.speak('Je vais bien', 'fr-FR', {}), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'fr-FR');
  voice.stopSpeaking();
});

test('native TTS ignores an installed voice that belongs to a different language', async () => {
  reset();
  const voice = await voicePromise;
  // Bangla-selected phone reading an English reply: the bn voice identifier must
  // not be forced onto the en-US system voice.
  assert.equal(voice.speak('I am fine', 'bn-BD', {}, 'voice-b'), true);
  await flush();
  assert.equal(nativeTtsOptions.language, 'en-US');
  assert.equal(nativeTtsOptions.voice, undefined);
  voice.stopSpeaking();
});

test('native TTS rejects blank text and stopSpeaking safely stops the provider', async () => {
  reset();
  const voice = await voicePromise;
  const errors: string[] = [];
  assert.equal(voice.speak('   ', 'bn-BD', {
    onError: (error) => errors.push(String(error)),
  }), false);
  assert.match(errors[0], /পড়ে শোনানোর মতো কোনো লেখা নেই/);
  voice.stopSpeaking();
  assert.ok(nativeStopCount >= 1);
});
test('cloud TTS failure falls back to the device voice using the selected language', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  // The selected locale is honored when cloud TTS has no verified voice.
  assert.equal(voice.speak('Hello', 'zu-ZA', {
    onStart: () => events.push('start'),
    onDone: () => events.push('done'),
    onError: () => events.push('error'),
  }), true);
  await flush();
  assert.equal(nativeTtsText, 'Hello');
  assert.equal(nativeTtsOptions.language, 'zu-ZA');
  nativeTtsOptions.onStart();
  assert.deepEqual(events, ['start']);
  voice.stopSpeaking();
});


test('stopping active speech notifies onStopped once and never reports completion', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  assert.equal(voice.speak('হ্যালো Badboy', 'bn-BD', {
    onDone: () => events.push('done'),
    onError: () => events.push('error'),
    onStopped: () => events.push('stopped'),
  }), true);
  await flush();
  assert.ok(nativeTtsOptions);
  voice.stopSpeaking();
  voice.stopSpeaking();
  assert.deepEqual(events, ['stopped']);
});

test('a new utterance settles the previous one with onStopped before it starts', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  assert.equal(voice.speak('প্রথম বার্তা', 'bn-BD', {
    onDone: () => events.push('first-done'),
    onStopped: () => events.push('first-stopped'),
  }), true);
  await flush();
  assert.equal(voice.speak('দ্বিতীয় বার্তা', 'bn-BD', {
    onDone: () => events.push('second-done'),
    onStopped: () => events.push('second-stopped'),
  }), true);
  await flush();
  assert.deepEqual(events, ['first-stopped']);
  assert.equal(nativeTtsText, 'দ্বিতীয় বার্তা');
  nativeTtsOptions.onDone();
  voice.stopSpeaking();
  assert.deepEqual(events, ['first-stopped', 'second-done']);
});

test('native TTS suppresses wake-word playback detection and releases it on finish or stop', async () => {
  reset();
  const voice = await voicePromise;
  const events: string[] = [];
  assert.equal(voice.isSpeechActive(), false);
  assert.equal(voice.speak('হ্যালো Badboy', 'bn-BD', {
    onStopped: () => events.push('stopped'),
  }), true);
  await flush();
  assert.equal(voice.isSpeechActive(), true);
  assert.deepEqual(wakePlaybackCalls, [true]);

  // Replacing an active utterance settles the old one (release) before the
  // new utterance suppresses detection again.
  assert.equal(voice.speak('আবার বলছি', 'bn-BD', {}), true);
  await flush();
  assert.equal(voice.isSpeechActive(), true);
  assert.deepEqual(wakePlaybackCalls, [true, false, true]);

  voice.stopSpeaking();
  assert.equal(voice.isSpeechActive(), false);
  assert.deepEqual(wakePlaybackCalls, [true, false, true, false]);
  assert.deepEqual(events, ['stopped']);

  // Stopping when nothing is playing must not emit extra suppression changes.
  voice.stopSpeaking();
  assert.deepEqual(wakePlaybackCalls, [true, false, true, false]);
});

test('finishing or failing native TTS releases wake-word suppression exactly once', async () => {
  reset();
  const voice = await voicePromise;
  const errors: string[] = [];
  assert.equal(voice.speak('শেষ বার্তা', 'bn-BD', {
    onError: (error) => errors.push(String(error)),
  }), true);
  await flush();
  assert.deepEqual(wakePlaybackCalls, [true]);
  nativeTtsOptions.onDone();
  assert.equal(voice.isSpeechActive(), false);
  assert.deepEqual(wakePlaybackCalls, [true, false]);
  // Late error callbacks from a settled run are ignored.
  nativeTtsOptions.onError(new Error('late'));
  assert.deepEqual(wakePlaybackCalls, [true, false]);
  assert.deepEqual(errors, []);

  reset();
  assert.equal(voice.speak('ত্রুটি', 'bn-BD', {
    onError: (error) => errors.push(String(error)),
  }), true);
  await flush();
  nativeTtsOptions.onError(new Error('provider failed'));
  assert.equal(voice.isSpeechActive(), false);
  assert.deepEqual(wakePlaybackCalls, [true, false]);
  assert.match(errors[0], /provider failed/);
});

test('blank native speech never toggles wake-word playback suppression', async () => {
  reset();
  const voice = await voicePromise;
  voice.speak('   ', 'bn-BD', {});
  assert.equal(voice.isSpeechActive(), false);
  assert.deepEqual(wakePlaybackCalls, []);
});

test('native transcript selection prefers the highest-confidence Bengali alternative', async () => {
  reset();
  const voice = await voicePromise;
  assert.equal(voice.selectBestRecognitionTranscript([
    { transcript: 'আমার সন্ধ্যায়', confidence: 0.31 },
    { transcript: 'আমার জন্য', confidence: 0.94 },
    { transcript: 'আমার সন্ধানে', confidence: 0.62 },
  ]), 'আমার জন্য');
  assert.equal(voice.selectBestRecognitionTranscript([
    { transcript: 'প্রথম বিকল্প' },
    { transcript: 'দ্বিতীয় বিকল্প' },
  ]), 'প্রথম বিকল্প');
});

test('stopped live conversation does not restart continuous recognition after an error or end', async () => {
  reset();
  const voice = await voicePromise;
  let active = true;
  const errors: string[] = [];
  let done = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      continuous: true,
      shouldContinue: () => active,
      onTranscript: () => {},
      onError: (error) => errors.push(error ?? ''),
      onDone: () => { done += 1; },
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    assert.equal(startCalls().length, 1);

    // Session inactive before the provider error arrives: no restart.
    active = false;
    listeners.get('error')?.({ error: 'no-speech' });
    mock.timers.tick(500);
    await flush();
    assert.equal(startCalls().length, 1);
    assert.deepEqual(errors, []);
    assert.equal(done, 1);
    cancel();
  } finally {
    mock.timers.reset();
  }

  reset();
  let activeSecond = true;
  let doneSecond = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      continuous: true,
      shouldContinue: () => activeSecond,
      onTranscript: () => {},
      onError: () => {},
      onDone: () => { doneSecond += 1; },
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    // End schedules a restart, but Stop happens before the 350ms timer fires.
    listeners.get('end')?.();
    activeSecond = false;
    mock.timers.tick(350);
    await flush();
    assert.equal(startCalls().length, 1);
    assert.equal(doneSecond, 1);
    cancel();
  } finally {
    mock.timers.reset();
  }
});

test('live continuous recognition still restarts while the session remains active', async () => {
  reset();
  const voice = await voicePromise;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      continuous: true,
      shouldContinue: () => true,
      onTranscript: () => {},
      onError: () => {},
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    assert.equal(startCalls().length, 1);
    listeners.get('error')?.({ error: 'no-speech' });
    mock.timers.tick(350);
    await flush();
    assert.equal(startCalls().length, 2);
    cancel();
  } finally {
    mock.timers.reset();
  }
});

test('a stopped session cancels a pending provider fallback retry', async () => {
  reset();
  const voice = await voicePromise;
  let active = true;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const cancel = voice.dictateOnce({
      lang: 'bn-BD',
      shouldContinue: () => active,
      onTranscript: () => {},
      onError: () => {},
    });
    for (let attempt = 0; attempt < 20 && startCalls().length === 0; attempt += 1) {
      await flush();
    }
    assert.equal(startCalls().length, 1);
    supportedLocales = ['en-US', 'bn'];
    localesByPackage['com.google.android.as'] = { locales: ['bn-BD'], installedLocales: [] };
    // First locale error schedules a 300ms provider retry; Stop lands first.
    listeners.get('error')?.({ error: 'language-not-supported' });
    active = false;
    mock.timers.tick(400);
    await flush();
    assert.equal(startCalls().length, 1);
    cancel();
  } finally {
    mock.timers.reset();
  }
});
