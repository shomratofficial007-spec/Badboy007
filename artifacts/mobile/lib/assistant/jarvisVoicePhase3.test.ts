import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyPronunciationDictionary,
  decideBargeIn,
  decideProactiveSpeech,
  findFocusedJarvisAlert,
  hasRealSpeechOnset,
  jarvisListenDeepLink,
  parseAlertIdParam,
  parseJarvisBubbleAction,
  parseJarvisVoiceLanguagePreference,
  parsePronunciationDictionaryJson,
  resolveJarvisVoiceLocale,
  shouldKeepForegroundListeningLoop,
  submitVoiceTranscriptUnified,
  summarizeAlertForSpeech,
  summarizeAlertsForSpeech,
  BARGE_IN_COOLDOWN_MS,
} from './jarvisVoicePhase3';
import type { JarvisAnswer, JarvisPendingAlert } from './jarvisMode';

const alert = (over: Partial<JarvisPendingAlert> = {}): JarvisPendingAlert => ({
  id: 'a1',
  kind: 'reminder',
  payload: { title: 'পানি খাও', body: 'এক গ্লাস পানি খাওয়ার সময় হয়েছে' },
  createdAt: '2027-01-01T00:00:00.000Z',
  notBefore: null,
  ...over,
});

const answer = (status: JarvisAnswer['status']): JarvisAnswer => ({ status, reply: 'ok' });

/* -------------------------------------------------------------- barge-in */

test('wake during TTS with barge-in on stops playback and listens', () => {
  const decision = decideBargeIn({
    bargeInEnabled: true,
    playbackActive: true,
    speechOnset: true,
    confidence: 0.9,
    nowMs: 10_000,
  });
  assert.deepEqual(decision, { action: 'stop-and-listen', reason: 'wake-during-playback' });
});

test('barge-in defaults ON when the setting is undefined', () => {
  const decision = decideBargeIn({ playbackActive: true, speechOnset: true, confidence: 0.9, nowMs: 1 });
  assert.equal(decision.action, 'stop-and-listen');
});

test('disabled barge-in never interrupts playback', () => {
  const decision = decideBargeIn({
    bargeInEnabled: false,
    playbackActive: true,
    speechOnset: true,
    confidence: 0.99,
    nowMs: 10_000,
  });
  assert.deepEqual(decision, { action: 'suppress', reason: 'disabled' });
});

test('echo/self-trigger guards: no speech onset or low confidence is suppressed', () => {
  assert.deepEqual(
    decideBargeIn({ playbackActive: true, speechOnset: false, confidence: 0.99, nowMs: 1 }),
    { action: 'suppress', reason: 'no-speech-onset' },
  );
  assert.deepEqual(
    decideBargeIn({ playbackActive: true, speechOnset: true, confidence: 0.3, nowMs: 1 }),
    { action: 'suppress', reason: 'low-confidence' },
  );
});

test('cooldown suppresses a second barge-in immediately after the first', () => {
  const last = 10_000;
  assert.deepEqual(
    decideBargeIn({ playbackActive: true, speechOnset: true, confidence: 0.9, nowMs: last + 100, lastBargeInMs: last }),
    { action: 'suppress', reason: 'cooldown' },
  );
  const later = decideBargeIn({
    playbackActive: true,
    speechOnset: true,
    confidence: 0.9,
    nowMs: last + BARGE_IN_COOLDOWN_MS,
    lastBargeInMs: last,
  });
  assert.equal(later.action, 'stop-and-listen');
});

test('recording/meeting capture is never interrupted', () => {
  assert.deepEqual(
    decideBargeIn({
      playbackActive: true,
      recordingOrMeeting: true,
      speechOnset: true,
      confidence: 0.9,
      nowMs: 1,
    }),
    { action: 'suppress', reason: 'recording' },
  );
});

test('no playback means nothing to barge into', () => {
  assert.deepEqual(
    decideBargeIn({ playbackActive: false, speechOnset: true, confidence: 0.9, nowMs: 1 }),
    { action: 'suppress', reason: 'not-playing' },
  );
});

/* ------------------------------------------------------- language pref */

test('auto preference preserves the existing voiceLanguage exactly', () => {
  assert.deepEqual(resolveJarvisVoiceLocale('auto', 'bn-BD'), {
    sttLocale: 'bn-BD',
    ttsLocale: 'bn-BD',
    languageGroup: 'bn',
    hindiLimited: false,
  });
  assert.equal(resolveJarvisVoiceLocale(undefined, 'en-GB').sttLocale, 'en-GB');
});

test('bn/en/hi preferences resolve to concrete locales; Hindi is marked limited', () => {
  assert.equal(resolveJarvisVoiceLocale('bn', 'en-US').sttLocale, 'bn-BD');
  assert.equal(resolveJarvisVoiceLocale('en', 'bn-BD').ttsLocale, 'en-US');
  const hindi = resolveJarvisVoiceLocale('hi', 'bn-BD');
  assert.equal(hindi.sttLocale, 'hi-IN');
  assert.equal(hindi.languageGroup, 'hi');
  assert.equal(hindi.hindiLimited, true);
});

test('unknown preference values parse to auto', () => {
  assert.equal(parseJarvisVoiceLanguagePreference('xx'), 'auto');
  assert.equal(parseJarvisVoiceLanguagePreference(42), 'auto');
  assert.equal(parseJarvisVoiceLanguagePreference('hi'), 'hi');
});

/* ------------------------------------------- pronunciation dictionary */

test('pronunciation dictionary replaces owner terms and ignores blanks', () => {
  assert.equal(
    applyPronunciationDictionary('Badboy কে বলো', { Badboy: 'ব্যাডবয়', '': 'x', ' ': 'y' }),
    'ব্যাডবয় কে বলো',
  );
});

/* ------------------------------------------------ proactive speech gate */

test('ambient + setting on speaks; quiet/off/setting-off/busy skip', () => {
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'ambient', speakAlertsEnabled: true }),
    { speak: true, reason: 'ambient-alert' },
  );
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'ambient', speakAlertsEnabled: false }),
    { speak: false, reason: 'setting-off' },
  );
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'quiet', speakAlertsEnabled: true }),
    { speak: false, reason: 'quiet' },
  );
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'off', speakAlertsEnabled: true }),
    { speak: false, reason: 'mode-off' },
  );
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'ambient', speakAlertsEnabled: true, recordingOrMeeting: true }),
    { speak: false, reason: 'busy' },
  );
  assert.deepEqual(
    decideProactiveSpeech({ mode: 'ambient', speakAlertsEnabled: true, userSpeaking: true }),
    { speak: false, reason: 'busy' },
  );
  // Original Phase 3 spec: ambient mode only — listening/working/alert skip.
  for (const mode of ['listening', 'working', 'alert'] as const) {
    assert.deepEqual(
      decideProactiveSpeech({ mode, speakAlertsEnabled: true }),
      { speak: false, reason: 'mode-off' },
      mode,
    );
  }
});

test('alert speech summary is one short capped line', () => {
  assert.equal(summarizeAlertForSpeech(alert()), 'পানি খাও — এক গ্লাস পানি খাওয়ার সময় হয়েছে');
  const long = alert({ payload: { title: 'T', body: 'x'.repeat(500) } });
  assert.ok(summarizeAlertForSpeech(long).length <= 180);
  assert.match(summarizeAlertsForSpeech([alert(), alert({ id: 'a2' })]), /পানি খাও/);
});

/* ------------------------------------------ foreground listening loop */

test('real speech onset requires measured mic/VAD/native signal — never hardcoded true', () => {
  assert.equal(hasRealSpeechOnset({ nowMs: 10_000 }), false);
  assert.equal(
    hasRealSpeechOnset({ nowMs: 10_000, wakeEventOnset: false, wakeEnergyDb: -70 }),
    false,
  );
  assert.equal(hasRealSpeechOnset({ nowMs: 10_000, wakeEventOnset: true }), true);
  assert.equal(hasRealSpeechOnset({ nowMs: 10_000, wakeEnergyDb: -40 }), true);
  assert.equal(hasRealSpeechOnset({ nowMs: 10_000, speechDetected: true }), true);
  assert.equal(hasRealSpeechOnset({ nowMs: 10_000, meteringActive: true }), true);
  assert.equal(
    hasRealSpeechOnset({ nowMs: 10_000, lastVoiceActivityAtMs: 9_500 }),
    true,
  );
  assert.equal(
    hasRealSpeechOnset({ nowMs: 10_000, lastVoiceActivityAtMs: 1_000 }),
    false,
  );
});

test('pronunciation dictionary JSON parser accepts string maps and rejects malformed input', () => {
  assert.deepEqual(parsePronunciationDictionaryJson(''), { ok: true, dictionary: {} });
  assert.deepEqual(
    parsePronunciationDictionaryJson('{"Badboy":"ব্যাডবয়","hello":"হ্যালো"}'),
    { ok: true, dictionary: { Badboy: 'ব্যাডবয়', hello: 'হ্যালো' } },
  );
  assert.equal(parsePronunciationDictionaryJson('{bad').ok, false);
  assert.equal(parsePronunciationDictionaryJson('["Badboy"]').ok, false);
  assert.equal(parsePronunciationDictionaryJson('{"Badboy": 5}').ok, false);
});

test('foreground loop only while listening mode and the setting is on', () => {
  assert.equal(shouldKeepForegroundListeningLoop({ foregroundListeningEnabled: true, mode: 'listening' }), true);
  assert.equal(shouldKeepForegroundListeningLoop({ foregroundListeningEnabled: true, mode: 'ambient' }), false);
  assert.equal(shouldKeepForegroundListeningLoop({ foregroundListeningEnabled: false, mode: 'listening' }), false);
  assert.equal(shouldKeepForegroundListeningLoop({ mode: 'listening' }), false);
});

/* ------------------------------------------------------ bubble deep link */

test('bubble deep link action=listen parses; other links do not trigger listening', () => {
  assert.equal(parseJarvisBubbleAction(jarvisListenDeepLink()), 'listen');
  assert.equal(parseJarvisBubbleAction('badboyai://jarvis?action=listen'), 'listen');
  assert.equal(parseJarvisBubbleAction('badboyai://jarvis'), null);
  assert.equal(parseJarvisBubbleAction('badboyai://jarvis?screen_context=hi'), null);
  assert.equal(parseJarvisBubbleAction('https://example.com/?action=listen'), null);
  assert.equal(parseJarvisBubbleAction('not a url'), null);
});

/* --------------------------------------- unified voice/text submission */

test('voice transcript uses the Jarvis router first, in both chats (same deps shape)', async () => {
  // Main chat and Developer mode chat both pass their own typed-send as
  // sendChat; the router-first behaviour must be identical either way.
  for (const sendChat of [async () => true, async () => false]) {
    const result = await submitVoiceTranscriptUnified('কালকের আবহাওয়া বলো', {
      askJarvis: async () => answer('completed'),
      sendChat,
    });
    assert.equal(result.via, 'jarvis-router');
  }
});

test('no_route falls through to the screen chat send for voice and text alike', async () => {
  const sent: string[] = [];
  const result = await submitVoiceTranscriptUnified('একটা চিঠি লিখে দাও', {
    askJarvis: async () => answer('no_route'),
    sendChat: async (text) => {
      sent.push(text);
      return true;
    },
  });
  assert.deepEqual(result, { via: 'chat', sent: true });
  assert.deepEqual(sent, ['একটা চিঠি লিখে দাও']);
});

test('router failure still delivers the transcript to ordinary chat', async () => {
  const result = await submitVoiceTranscriptUnified('hello', {
    askJarvis: async () => {
      throw new Error('router down');
    },
    sendChat: async () => true,
  });
  assert.deepEqual(result, { via: 'chat', sent: true });
});

/* --------------------------------------- notification-tap alert context */

test('alertId param parses string/string[] and rejects blanks', () => {
  assert.equal(parseAlertIdParam('a1'), 'a1');
  assert.equal(parseAlertIdParam(['a2', 'a1']), 'a2');
  assert.equal(parseAlertIdParam('  '), null);
  assert.equal(parseAlertIdParam(undefined), null);
  assert.equal(parseAlertIdParam([]), null);
});

test('focused alert resolves from delivered first, then scheduled, else null', () => {
  const delivered = alert({ id: 'a1' });
  const scheduled = alert({ id: 'a2', notBefore: '2027-02-01T00:00:00.000Z' });
  assert.equal(findFocusedJarvisAlert([delivered], [scheduled], 'a1'), delivered);
  assert.equal(findFocusedJarvisAlert([delivered], [scheduled], 'a2'), scheduled);
  assert.equal(findFocusedJarvisAlert([delivered], [scheduled], 'missing'), null);
  assert.equal(findFocusedJarvisAlert([delivered], [scheduled], null), null);
});

test('typed and voice share the unified flow in main chat and Developer chat alike', async () => {
  // Both screens now try the router inside their normal send; simulate each
  // screen's sendChat stub and both input modes through the same helper.
  const flows = [
    ['main-chat typed', async (_text: string) => true],
    ['main-chat voice', async (_text: string) => true],
    ['developer typed', async (_text: string) => true],
    ['developer voice', async (_text: string) => true],
  ] as const;
  for (const [label, sendChat] of flows) {
    const routed = await submitVoiceTranscriptUnified('search the web', {
      askJarvis: async () => answer('needs_approval'),
      sendChat,
    });
    assert.equal(routed.via, 'jarvis-router', label);
    const fellBack = await submitVoiceTranscriptUnified('hello there', {
      askJarvis: async () => answer('no_route'),
      sendChat,
    });
    assert.deepEqual(fellBack, { via: 'chat', sent: true }, label);
  }
});

test('empty transcript is rejected without touching router or chat', async () => {
  let calls = 0;
  const result = await submitVoiceTranscriptUnified('   ', {
    askJarvis: async () => {
      calls += 1;
      return answer('completed');
    },
    sendChat: async () => {
      calls += 1;
      return true;
    },
  });
  assert.deepEqual(result, { via: 'rejected', reason: 'empty' });
  assert.equal(calls, 0);
});
