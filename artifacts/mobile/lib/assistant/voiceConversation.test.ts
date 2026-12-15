import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  shouldAutoSubmitVoiceTranscript,
  shouldContinueVoiceConversation,
  shouldContinueVoiceSession,
  getWakeResumeDecision,
  shouldSpeakAssistantReply,
  shouldAutoSpeakTextReply,
  shouldExpireWakeWordFollowup,
  VOICE_MAX_RECORDING_MS,
  WAKE_WORD_FOLLOWUP_TIMEOUT_MS,
  VOICE_STANDBY_NOTIFICATION_TEXT,
  isSpeechConfidenceAcceptable,
  isVoiceTranscriptEligibleForAutoSubmit,
  resolveVoiceSubmission,
  getVoiceStandbyNotificationText,
  getFloatingVoiceStatusText,
} from './voiceConversation';

test('Hey Badboy follow-up waits 25 seconds before returning to wake-word standby', () => {
  assert.equal(WAKE_WORD_FOLLOWUP_TIMEOUT_MS, 25_000);
  assert.equal(shouldExpireWakeWordFollowup('wake', false), true);
  assert.equal(shouldExpireWakeWordFollowup('wake', true), false);
  assert.equal(shouldExpireWakeWordFollowup('live', false), false);
});

test('manual microphone sessions do not expire from an idle timeout', () => {
  assert.equal(shouldExpireWakeWordFollowup('manual', false), false);
  assert.equal(shouldContinueVoiceConversation('manual', true), true);
  assert.equal(shouldContinueVoiceConversation('live', true), true);
});

test('a stopped or missing voice session cannot restart capture', () => {
  assert.equal(shouldContinueVoiceConversation('manual', false), false);
  assert.equal(shouldContinueVoiceConversation('wake', false), false);
  assert.equal(shouldContinueVoiceConversation('live', false), false);
  assert.equal(shouldContinueVoiceConversation(null, true), false);
});

test('a forced recorded fallback survives native teardown but not an explicit stop', () => {
  assert.equal(shouldContinueVoiceConversation('manual', false, true), true);
  assert.equal(shouldContinueVoiceConversation('live', false, true), true);
  assert.equal(shouldContinueVoiceConversation('wake', false, true), true);
  assert.equal(shouldContinueVoiceConversation(null, true, true), false);
});

test('a restored voice session outranks a stale wake resume', () => {
  assert.equal(getWakeResumeDecision('manual', false), 'session-active');
  assert.equal(getWakeResumeDecision('wake', false), 'session-active');
  assert.equal(getWakeResumeDecision('live', true), 'session-active');
  assert.equal(getWakeResumeDecision(null, false), 'disabled');
  assert.equal(getWakeResumeDecision(null, true), 'resume');
});

test('manual dictation always stays editable until the user explicitly sends it', () => {
  assert.equal(shouldAutoSubmitVoiceTranscript(false, null), false);
  assert.equal(shouldAutoSubmitVoiceTranscript(false, 'manual'), false);
  assert.equal(shouldAutoSubmitVoiceTranscript(true, null), false);
  assert.equal(shouldAutoSubmitVoiceTranscript(true, 'manual'), false);
});

test('wake-word turns follow the auto-submit setting while live voice always submits', () => {
  assert.equal(shouldAutoSubmitVoiceTranscript(false, 'wake'), false);
  assert.equal(shouldAutoSubmitVoiceTranscript(true, 'wake'), true);
  assert.equal(shouldAutoSubmitVoiceTranscript(false, 'live'), true);
  assert.equal(shouldAutoSubmitVoiceTranscript(true, 'live'), true);
});

test('only wake-word auto-submit and explicit live sessions restart capture', () => {
  assert.equal(shouldContinueVoiceSession('manual', false), false);
  assert.equal(shouldContinueVoiceSession('manual', true), false);
  assert.equal(shouldContinueVoiceSession('wake', false), false);
  assert.equal(shouldContinueVoiceSession('wake', true), true);
  assert.equal(shouldContinueVoiceSession('live', false), true);
  assert.equal(shouldContinueVoiceSession('live', true), true);
  assert.equal(shouldContinueVoiceSession(null, true), false);
});

test('automatic TTS requires an active voice session and enabled Voice Output', () => {
  assert.equal(shouldSpeakAssistantReply(false, false), false);
  assert.equal(shouldSpeakAssistantReply(false, true), false);
  assert.equal(shouldSpeakAssistantReply(true, false), false);
  assert.equal(shouldSpeakAssistantReply(true, true), true);
});

test('text-chat auto-speak requires the setting and never overlaps a voice session or a stopped turn', () => {
  assert.equal(shouldAutoSpeakTextReply(false, true, false, false), false);
  assert.equal(shouldAutoSpeakTextReply(true, false, false, false), false);
  assert.equal(shouldAutoSpeakTextReply(true, true, true, false), false);
  assert.equal(shouldAutoSpeakTextReply(true, true, false, true), false);
  assert.equal(shouldAutoSpeakTextReply(true, true, false, false), true);
});

test('offline standby notification preserves the requested wake-word reactivation instruction', () => {
  assert.equal(VOICE_STANDBY_NOTIFICATION_TEXT, "Badboy AI Offline — আবার সক্রিয় করতে বলুন, ‘Hey Badboy’।");
});

test('a spoken turn has a bounded recording safety cap', () => {
  assert.equal(VOICE_MAX_RECORDING_MS, 120_000);
});

test('speech auto-submit requires explicit high-confidence recognition metadata', () => {
  assert.equal(isSpeechConfidenceAcceptable(0.9), true);
  assert.equal(isSpeechConfidenceAcceptable(0.55), true);
  assert.equal(isSpeechConfidenceAcceptable(0.54), false);
  assert.equal(isSpeechConfidenceAcceptable(null), false);
  assert.equal(isSpeechConfidenceAcceptable(undefined), false);
  assert.equal(isSpeechConfidenceAcceptable(Number.NaN), false);
  assert.equal(isSpeechConfidenceAcceptable(-0.1), false);
  assert.equal(isSpeechConfidenceAcceptable(1.1), false);
});

test('automatic voice submission rejects low-quality transcript artifacts but preserves Bangla, English and mixed speech', () => {
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('আমি বাসায় আছি', 0.91), true);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('hello Badboy', 0.82), true);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('হ্যালো Badboy', 0.78), true);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('না', 0.7), true);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('ও', 0.99), false);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('!!!', 0.99), false);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('aaaaaa', 0.99), false);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('আমি বলছি', 0.54), false);
  assert.equal(isVoiceTranscriptEligibleForAutoSubmit('   ', 0.99), false);
});

test('voice submission resolves sent, not-sent, rejected and synchronously thrown sends', async () => {
  assert.deepEqual(await resolveVoiceSubmission(() => Promise.resolve(true)), { status: 'sent' });
  assert.deepEqual(await resolveVoiceSubmission(() => Promise.resolve(false)), { status: 'not-sent' });
  const failure = new Error('send failed');
  assert.deepEqual(await resolveVoiceSubmission(() => Promise.reject(failure)), { status: 'failed', error: failure });
  const synchronousFailure = new Error('send threw before returning a promise');
  assert.deepEqual(await resolveVoiceSubmission(() => { throw synchronousFailure; }), { status: 'failed', error: synchronousFailure });
});

test('standby notification only promises Hey Badboy when wake-word input and consent are enabled', () => {
  assert.equal(getVoiceStandbyNotificationText(true, true, true, true), VOICE_STANDBY_NOTIFICATION_TEXT);
  assert.match(getVoiceStandbyNotificationText(false, true, true, true), /Settings/);
  assert.match(getVoiceStandbyNotificationText(true, false, true, true), /Settings/);
  assert.match(getVoiceStandbyNotificationText(true, true, false, true), /Settings/);
});

test('standby notification does not claim wake-word readiness before listener startup succeeds', () => {
  assert.match(getVoiceStandbyNotificationText(true, true, true, false), /Settings/);
});

test('floating voice status prioritizes standby, listen, speak, think, then live', () => {
  const base = {
    voiceStandbyOffline: false,
    wakeWordEnabled: true,
    voiceInputEnabled: true,
    voiceProcessingConsent: true,
    wakeWordReady: true,
    transcribing: false,
    listening: false,
    liveTranscript: '',
    speakingMessageId: null as string | null,
    speakingText: '',
    busy: false,
    voiceSessionMode: null as null,
  };
  assert.equal(getFloatingVoiceStatusText({ ...base, voiceStandbyOffline: true }), VOICE_STANDBY_NOTIFICATION_TEXT);
  assert.equal(getFloatingVoiceStatusText({ ...base, transcribing: true }), 'কথা লেখা হচ্ছে…');
  assert.equal(getFloatingVoiceStatusText({ ...base, listening: true, liveTranscript: 'হ্যালো' }), 'শুনছি: হ্যালো');
  assert.equal(getFloatingVoiceStatusText({ ...base, listening: true }), 'শুনছি…');
  assert.equal(getFloatingVoiceStatusText({ ...base, speakingMessageId: 'm1', speakingText: 'উত্তর' }), 'বলছি: উত্তর');
  assert.equal(getFloatingVoiceStatusText({ ...base, speakingMessageId: 'm1' }), 'বলছি…');
  assert.equal(getFloatingVoiceStatusText({ ...base, busy: true }), 'ভাবছি…');
  assert.equal(getFloatingVoiceStatusText({ ...base, voiceSessionMode: 'live' }), 'লাইভ ভয়েস চালু · কথা বলুন');
  assert.equal(getFloatingVoiceStatusText(base), 'Badboy প্রস্তুত');
});
