import { getVoiceStandbyNotificationText } from './voiceConversation';

export type ChatVoiceSessionMode = 'wake' | 'manual' | 'live' | null;

export type ChatHeaderStatusInput = {
  transcribing: boolean;
  listening: boolean;
  wakeDetected: boolean;
  speakingMessageId: string | null;
  busy: boolean;
  chainProviderLabel: string | null;
  voiceSessionMode: ChatVoiceSessionMode;
  onlineAI: boolean;
};

/** Header badge text — chat/online state, not permanent offline-from-standby. */
export function getChatHeaderStatusText(input: ChatHeaderStatusInput): string {
  if (input.transcribing) return 'কথা লেখা হচ্ছে…';
  if (input.listening) return input.wakeDetected ? 'Hey Badboy সনাক্ত হয়েছে!' : 'শুনছি…';
  if (input.speakingMessageId) return 'Badboy বলছে…';
  if (input.busy) {
    return input.chainProviderLabel
      ? `Badboy ভাবছে… (${input.chainProviderLabel})`
      : 'Badboy ভাবছে…';
  }
  if (input.voiceSessionMode === 'wake' || input.voiceSessionMode === 'live') {
    return 'লাইভ ভয়েস চালু · কথা বলুন';
  }
  if (!input.onlineAI) return 'অফলাইন মোড';
  return 'Badboy প্রস্তুত';
}

export function getChatHeaderStatusColor(
  input: Pick<ChatHeaderStatusInput, 'listening' | 'transcribing' | 'speakingMessageId' | 'busy' | 'voiceSessionMode' | 'onlineAI'>,
  colors: { primary: string; destructive: string; secondaryForeground: string },
): string {
  if (input.listening || input.transcribing || input.speakingMessageId) return colors.primary;
  if (input.busy || input.voiceSessionMode === 'wake' || input.voiceSessionMode === 'live') return '#f59e0b';
  if (!input.onlineAI) return colors.destructive;
  return colors.secondaryForeground;
}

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
  voiceSessionMode: ChatVoiceSessionMode;
};

/** Bubble / notification status text for live voice turns. */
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
