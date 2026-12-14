export const WAKE_WORD_FOLLOWUP_TIMEOUT_MS = 25_000;

/** Exact offline/standby notification shown after the user closes a voice session. */
export const VOICE_STANDBY_NOTIFICATION_TEXT = "Badboy AI Offline — আবার সক্রিয় করতে বলুন, ‘Hey Badboy’।";

/** Do not tell users to say Hey Badboy when wake-word capture is disabled or lacks consent. */
export function getVoiceStandbyNotificationText(
  wakeWordEnabled: boolean,
  voiceInputEnabled: boolean,
  voiceProcessingConsent: boolean,
  wakeWordReady: boolean,
): string {
  return wakeWordEnabled && voiceInputEnabled && voiceProcessingConsent && wakeWordReady
    ? VOICE_STANDBY_NOTIFICATION_TEXT
    : 'Badboy AI Offline — Hey Badboy চালু করতে Settings-এ Voice Input, Voice Consent ও Wake Word চালু করুন।';
}

/** Safety cap for a single spoken turn; continuous sessions start a fresh turn afterwards. */
export const VOICE_MAX_RECORDING_MS = 120_000;

export type VoiceConversationMode = 'wake' | 'manual' | 'live' | null;

/** Manual voice stays open until the user stops it; wake-word follow-up expires only before speech starts. */
export function shouldExpireWakeWordFollowup(
  mode: VoiceConversationMode,
  speechDetected: boolean,
): boolean {
  return mode === 'wake' && !speechDetected;
}

/**
 * A follow-up capture may restart only while the originating voice session is
 * still active. A forced recorded fallback may restart after the native
 * recognizer already ended the session, as long as the user has not stopped it
 * (mode is still set).
 */
export function shouldContinueVoiceConversation(
  mode: VoiceConversationMode,
  active: boolean,
  force = false,
): boolean {
  return mode !== null && (active || force);
}

/**
 * Decide whether a queued wake-word resume may run. A non-null mode means a
 * voice session (including the recorded fallback restored after a native
 * error) owns the microphone, so the stale resume must not clear its active
 * flag. Returning `disabled` is the only case that may deactivate standby.
 */
export type WakeResumeDecision = 'session-active' | 'disabled' | 'resume';

export function getWakeResumeDecision(
  mode: VoiceConversationMode,
  wakeWordAllowed: boolean,
): WakeResumeDecision {
  if (mode !== null) return 'session-active';
  return wakeWordAllowed ? 'resume' : 'disabled';
}

/**
 * Manual dictation always remains editable in the composer until the user sends it.
 * Wake-word turns follow the auto-submit setting; explicit live sessions submit continuously.
 */
export function shouldAutoSubmitVoiceTranscript(
  autoSubmitEnabled: boolean,
  sessionMode: VoiceConversationMode,
): boolean {
  return sessionMode === 'live' || (sessionMode === 'wake' && autoSubmitEnabled);
}

/** Automatic assistant speech is allowed only inside an active voice conversation. */
export function shouldSpeakAssistantReply(
  voiceSessionActive: boolean,
  voiceOutputEnabled: boolean,
): boolean {
  return voiceSessionActive && voiceOutputEnabled;
}

/**
 * Text-chat auto-speak applies only outside a voice session, and a session stop
 * suppresses the reply that was already in flight.
 */
export function shouldAutoSpeakTextReply(
  autoSpeakReplies: boolean,
  voiceOutputEnabled: boolean,
  voiceSessionActive: boolean,
  suppressAutoSpeak: boolean,
): boolean {
  return autoSpeakReplies &&
    voiceOutputEnabled &&
    !voiceSessionActive &&
    !suppressAutoSpeak;
}

/** Only enabled wake-word auto-submit and explicit live sessions restart capture automatically. */
export function shouldContinueVoiceSession(
  sessionMode: VoiceConversationMode,
  autoSubmitEnabled: boolean,
): boolean {
  return sessionMode === 'live' || (sessionMode === 'wake' && autoSubmitEnabled);
}


/**
 * Conservative final-transcript gate for automatic voice submission.
 * It rejects missing/one-character/punctuation-only results and obvious repeated-character
 * artifacts, while accepting Bengali, English, and mixed-script phrases. It is not
 * a semantic speech classifier; acoustic validation remains a device-level requirement.
 */
export function isVoiceTranscriptEligibleForAutoSubmit(
  transcript: string,
  confidence: number | null | undefined,
  minimumConfidence = 0.55,
): boolean {
  if (!isSpeechConfidenceAcceptable(confidence, minimumConfidence)) return false;
  const normalized = transcript.normalize('NFKC').trim();
  if (!normalized || normalized.length > 4000) return false;
  const spokenCharacters = normalized.match(/[\p{L}\p{N}]/gu) ?? [];
  // Bengali short acknowledgements such as "না" and "হ্যাঁ" include vowel
  // marks that are not Unicode letters, so letter count alone rejects them.
  const shortAcknowledgements = new Set(['না', 'হ্যাঁ', 'জি', 'হুম']);
  if (spokenCharacters.length < 2 && !shortAcknowledgements.has(normalized.toLocaleLowerCase())) return false;
  // Filter common recognizer artifacts such as "aaaaaa" without rejecting repeated
  // words or valid short Bengali/English responses.
  if (/^(.)\1{3,}$/u.test(spokenCharacters.join('').toLowerCase())) return false;
  return true;
}

/** Auto-submit only when the recognizer supplies an explicit, finite confidence score. */
export function isSpeechConfidenceAcceptable(
  confidence: number | null | undefined,
  minimum = 0.55,
): boolean {
  return typeof confidence === 'number' &&
    Number.isFinite(confidence) &&
    confidence >= minimum &&
    confidence <= 1 &&
    Number.isFinite(minimum) &&
    minimum >= 0 &&
    minimum <= 1;
}

/** Convert a rejected voice-send promise into an explicit result for UI recovery. */
export type VoiceSubmissionResult =
  | { status: 'sent' }
  | { status: 'not-sent' }
  | { status: 'failed'; error: unknown };

export async function resolveVoiceSubmission(
  submit: () => Promise<boolean>,
): Promise<VoiceSubmissionResult> {
  try {
    return (await submit()) ? { status: 'sent' } : { status: 'not-sent' };
  } catch (error) {
    // Calling submit() inside try also catches synchronous throws before a Promise is returned.
    return { status: 'failed', error };
  }
}

/** Live bubble / status-bar text for the current voice/chat turn. Pure — no React. */
export type FloatingVoiceStatusInput = {
  voiceStandbyOffline: boolean;
  wakeWordEnabled: boolean;
  voiceInputEnabled: boolean;
  voiceProcessingConsent: boolean;
  wakeWordReady: boolean;
  transcribing: boolean;
  listening: boolean;
  liveTranscript: string;
  speakingMessageId: string | null;
  speakingText: string;
  busy: boolean;
  voiceSessionMode: VoiceConversationMode;
};

export function getFloatingVoiceStatusText(input: FloatingVoiceStatusInput): string {
  if (input.voiceStandbyOffline) {
    return getVoiceStandbyNotificationText(
      input.wakeWordEnabled,
      input.voiceInputEnabled,
      input.voiceProcessingConsent,
      input.wakeWordReady,
    );
  }
  if (input.transcribing) return 'কথা লেখা হচ্ছে…';
  if (input.listening && input.liveTranscript) return `শুনছি: ${input.liveTranscript}`;
  if (input.listening) return 'শুনছি…';
  if (input.speakingMessageId) {
    return input.speakingText ? `বলছি: ${input.speakingText}` : 'বলছি…';
  }
  if (input.busy) return 'ভাবছি…';
  if (input.voiceSessionMode === 'wake' || input.voiceSessionMode === 'live') {
    return 'লাইভ ভয়েস চালু · কথা বলুন';
  }
  return 'Badboy প্রস্তুত';
}
