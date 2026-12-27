import { StyleSheet } from 'react-native';
import { RecordingPresets } from 'expo-audio';

import type { ChatMessage } from '@/lib/assistant/types';

/** Same options as main chat screen voice recorder. */
export const VOICE_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  // Android VOICE_COMMUNICATION asks the platform to use AEC/AGC when available.
  android: {
    ...RecordingPresets.HIGH_QUALITY.android,
    audioSource: 'voice_communication' as const,
  },
  isMeteringEnabled: true,
};

/** Failed recordings stay in cache only long enough for an in-app retry. */
export const VOICE_RETRY_TTL_MS = 5 * 60 * 1000;

export function newMessage(role: ChatMessage['role'], content = ''): ChatMessage {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    content,
    createdAt: new Date().toISOString(),
  };
}

export const chatScreenStyles = StyleSheet.create({
  screen: { flex: 1 },
  messageList: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 },
  improveButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, marginTop: 4 },
});
