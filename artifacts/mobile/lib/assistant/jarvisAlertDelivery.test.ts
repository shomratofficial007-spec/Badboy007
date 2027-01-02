import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearJarvisAlertSpeechQueue,
  deliverJarvisPendingAlerts,
  fetchPendingJarvisAlerts,
  getQueuedJarvisAlertSpeechCount,
  hasProcessedJarvisAlert,
  isJarvisUserSpeaking,
  pumpSpeechQueue,
  resetJarvisAlertDeliveryState,
  setJarvisUserSpeaking,
} from './jarvisAlertDelivery';
import type { JarvisPendingAlert } from './jarvisMode';

const alert = (over: Partial<JarvisPendingAlert> = {}): JarvisPendingAlert => ({
  id: 'alert-1',
  kind: 'reminder',
  payload: { title: 'পানি খাও', body: 'এক গ্লাস পানি খাওয়ার সময় হয়েছে' },
  createdAt: '2027-01-01T00:00:00.000Z',
  notBefore: null,
  ...over,
});

const baseSettings = {
  voiceOutputEnabled: true,
  jarvisSpeakAlerts: true,
  jarvisVoiceLanguage: 'auto' as const,
  voiceLanguage: 'bn-BD',
  voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
  jarvisRecordingMode: false,
  pronunciationDictionary: { Badboy: 'ব্যাডবয়' },
};

function collectSpeak() {
  const calls: Array<{ text: string; locale: string; voiceId?: string | null }> = [];
  const speak = (text: string, locale: string, _callbacks: Record<string, unknown>, voiceId?: string | null) => {
    calls.push({ text, locale, voiceId });
    return true;
  };
  return { calls, speak };
}

test.beforeEach(() => {
  resetJarvisAlertDeliveryState();
});

test('speaks the first delivery in ambient mode once and dedupes by alert id', () => {
  const { calls, speak } = collectSpeak();
  const first = deliverJarvisPendingAlerts({
    alerts: [alert()],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
  });
  assert.deepEqual(first.spokenIds, ['alert-1']);
  assert.equal(first.skippedReason, null);
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /পানি খাও/);
  assert.equal(calls[0].locale, 'bn-BD');
  assert.equal(calls[0].voiceId, 'edge:bn-BD-NabanitaNeural');
  assert.equal(hasProcessedJarvisAlert('alert-1'), true);

  // Second poll/other surface returns the same id: never spoken twice.
  const second = deliverJarvisPendingAlerts({
    alerts: [alert()],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
  });
  assert.deepEqual(second.processedIds, []);
  assert.deepEqual(second.spokenIds, []);
  assert.equal(calls.length, 1);
});

test('skips quiet, off, speakAlerts=false, voiceOutput=false, recording mode and user speaking but marks processed', () => {
  const cases: Array<{
    label: string;
    mode: 'ambient' | 'quiet' | 'off' | 'listening';
    settings?: Partial<typeof baseSettings>;
    runtime?: { userSpeaking?: boolean; recordingOrMeeting?: boolean };
    expectedReason: string;
  }> = [
    { label: 'quiet', mode: 'quiet', expectedReason: 'quiet' },
    { label: 'off', mode: 'off', expectedReason: 'mode-off' },
    { label: 'speakAlerts false', mode: 'ambient', settings: { jarvisSpeakAlerts: false }, expectedReason: 'setting-off' },
    { label: 'voiceOutput off', mode: 'ambient', settings: { voiceOutputEnabled: false }, expectedReason: 'voice-output-off' },
    { label: 'recording mode', mode: 'ambient', settings: { jarvisRecordingMode: true }, expectedReason: 'busy' },
    { label: 'user speaking', mode: 'ambient', runtime: { userSpeaking: true }, expectedReason: 'busy' },
    { label: 'recording runtime flag', mode: 'ambient', runtime: { recordingOrMeeting: true }, expectedReason: 'busy' },
    // Ambient-only spec: listening mode must skip like off/quiet.
    { label: 'listening mode', mode: 'listening', expectedReason: 'mode-off' },
  ];
  for (const item of cases) {
    resetJarvisAlertDeliveryState();
    const { calls, speak } = collectSpeak();
    const result = deliverJarvisPendingAlerts({
      alerts: [alert({ id: `skip-${item.label}` })],
      mode: item.mode,
      settings: { ...baseSettings, ...(item.settings ?? {}) },
      runtime: item.runtime,
      speak,
    });
    assert.equal(result.spokenIds.length, 0, item.label);
    assert.equal(result.skippedReason, item.expectedReason, item.label);
    assert.equal(calls.length, 0, item.label);
    assert.equal(hasProcessedJarvisAlert(`skip-${item.label}`), true, item.label);
  }
});

test('uses the shared runtime user-speaking state set by surfaces', () => {
  setJarvisUserSpeaking('jarvis-mode', true);
  assert.equal(isJarvisUserSpeaking(), true);
  const { calls, speak } = collectSpeak();
  const skipped = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'busy-1' })],
    mode: 'ambient',
    settings: baseSettings,
    speak,
  });
  assert.equal(skipped.skippedReason, 'busy');
  assert.equal(calls.length, 0);

  setJarvisUserSpeaking('jarvis-mode', false);
  assert.equal(isJarvisUserSpeaking(), false);
  const spoken = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'busy-2' })],
    mode: 'ambient',
    settings: baseSettings,
    speak,
  });
  assert.deepEqual(spoken.spokenIds, ['busy-2']);
  assert.equal(calls.length, 1);
});

test('applies the pronunciation dictionary and Jarvis TTS locale', () => {
  const { calls, speak } = collectSpeak();
  deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'dict-1', payload: { title: 'Badboy check', body: 'Badboy is ready' } })],
    mode: 'ambient',
    settings: {
      ...baseSettings,
      jarvisVoiceLanguage: 'en',
      pronunciationDictionary: { Badboy: 'ব্যাডবয়' },
    },
    runtime: { userSpeaking: false },
    speak,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text.includes('ব্যাডবয়'), true);
  assert.equal(calls[0].text.includes('Badboy'), false);
  assert.equal(calls[0].locale, 'en-US');

  // Hindi resolves to hi-IN; the locale is passed to TTS even though device
  // voice availability is an explicit platform limitation.
  resetJarvisAlertDeliveryState();
  deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'dict-2', payload: { title: 'नमस्ते', body: 'पानी पियो' } })],
    mode: 'ambient',
    settings: { ...baseSettings, jarvisVoiceLanguage: 'hi', pronunciationDictionary: {} },
    runtime: { userSpeaking: false },
    speak,
  });
  assert.equal(calls[1].locale, 'hi-IN');
});

test('single-flight pending fetch shares one in-flight request between surfaces', async () => {
  let resolveFetch!: (alerts: JarvisPendingAlert[]) => void;
  let calls = 0;
  const listPending = () => {
    calls += 1;
    return new Promise<JarvisPendingAlert[]>((resolve) => {
      resolveFetch = resolve;
    });
  };
  const first = fetchPendingJarvisAlerts(listPending);
  const second = fetchPendingJarvisAlerts(listPending);
  assert.equal(calls, 1);
  resolveFetch([alert()]);
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.equal(a.length, 1);

  // Once settled, a later poll starts a fresh request.
  const third = fetchPendingJarvisAlerts(async () => [alert({ id: 'alert-2' })]);
  const result = await third;
  assert.equal(result[0].id, 'alert-2');
});

test('queues alert speech behind busy TTS and speaks it once TTS is idle', () => {
  resetJarvisAlertDeliveryState();
  let ttsBusy = true;
  const calls: Array<{ text: string; callbacks: Record<string, unknown> }> = [];
  const speak = (text: string, _locale: string, callbacks: Record<string, unknown>) => {
    calls.push({ text, callbacks });
    return true;
  };
  const queued = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'queued-1' })],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
    isSpeechActive: () => ttsBusy,
  });
  assert.equal(queued.queued, true);
  assert.deepEqual(queued.spokenIds, []);
  assert.equal(calls.length, 0, 'must not interrupt the playing reply');
  assert.equal(getQueuedJarvisAlertSpeechCount(), 1);

  // Still busy: pump is a no-op.
  pumpSpeechQueue();
  assert.equal(calls.length, 0);

  ttsBusy = false;
  pumpSpeechQueue();
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /পানি খাও/);
  assert.equal(getQueuedJarvisAlertSpeechCount(), 0);

  // Finishing the queued utterance settles the queue cleanly.
  (calls[0].callbacks.onDone as () => void)();
  assert.equal(getQueuedJarvisAlertSpeechCount(), 0);
});

test('speaks immediately when TTS is idle and queues a second alert behind the first', () => {
  resetJarvisAlertDeliveryState();
  const calls: Array<{ text: string; callbacks: Record<string, unknown> }> = [];
  const speak = (text: string, _locale: string, callbacks: Record<string, unknown>) => {
    calls.push({ text, callbacks });
    return true;
  };
  const first = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'idle-1' })],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
    isSpeechActive: () => false,
  });
  assert.equal(first.queued, false);
  assert.deepEqual(first.spokenIds, ['idle-1']);
  assert.equal(calls.length, 1);

  // First utterance still playing (no callback yet): second waits in queue.
  const second = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'idle-2', payload: { title: 'দ্বিতীয় সতর্কতা' } })],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
    isSpeechActive: () => false,
  });
  assert.equal(second.queued, true);
  assert.equal(calls.length, 1);
  assert.equal(getQueuedJarvisAlertSpeechCount(), 1);

  (calls[0].callbacks.onDone as () => void)();
  assert.equal(calls.length, 2);
  assert.match(calls[1].text, /দ্বিতীয় সতর্কতা/);
  (calls[1].callbacks.onDone as () => void)();
});

test('queued speech re-checks live user-speaking at drain time and clear drops pending items', () => {
  resetJarvisAlertDeliveryState();
  let ttsBusy = true;
  const calls: Array<{ text: string; callbacks: Record<string, unknown> }> = [];
  const speak = (text: string, _locale: string, callbacks: Record<string, unknown>) => {
    calls.push({ text, callbacks });
    return true;
  };
  const queued = deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'drain-1' })],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
    isSpeechActive: () => ttsBusy,
  });
  assert.equal(queued.queued, true);
  assert.equal(getQueuedJarvisAlertSpeechCount(), 1);

  // User starts speaking after enqueue: drain must wait, not speak over them.
  setJarvisUserSpeaking('chat', true);
  ttsBusy = false;
  pumpSpeechQueue();
  assert.equal(calls.length, 0);
  assert.equal(getQueuedJarvisAlertSpeechCount(), 1);

  setJarvisUserSpeaking('chat', false);
  pumpSpeechQueue();
  assert.equal(calls.length, 1);
  (calls[0].callbacks.onDone as () => void)();

  // Barge-in/bubble-listen clears pending queue so it never fires later.
  ttsBusy = true;
  deliverJarvisPendingAlerts({
    alerts: [alert({ id: 'drain-2' })],
    mode: 'ambient',
    settings: baseSettings,
    runtime: { userSpeaking: false },
    speak,
    isSpeechActive: () => ttsBusy,
  });
  assert.equal(getQueuedJarvisAlertSpeechCount(), 1);
  clearJarvisAlertSpeechQueue();
  assert.equal(getQueuedJarvisAlertSpeechCount(), 0);
  ttsBusy = false;
  pumpSpeechQueue();
  assert.equal(calls.length, 1, 'cleared alert must never be spoken');
});
