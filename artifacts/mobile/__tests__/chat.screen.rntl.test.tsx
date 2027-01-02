import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ExpoAudio from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import React from 'react';
import { Alert, Platform, Share } from 'react-native';

import { deleteAttachment, transcribeAudio, transcribeRecordedAudio, uploadAgentAttachment } from '@/lib/assistant/api';
import {
  blobToBase64,
  isBrowserRecordingSupported,
  startBrowserRecording,
} from '@/lib/assistant/browserRecording';
import type { ChatMessage } from '@/lib/assistant/types';
import {
  dictateOnce,
  getVoiceErrorMessage,
  isDictationAvailable,
  isSpeechActive,
  isVoiceActivityFrame,
  shouldStopVoiceRecordingForSilence,
  shouldUseNativeAndroidDictation,
  speak,
  stopSpeaking,
  updateVoiceActivityWindow,
  updateVoiceRecordingLifecycle,
} from '@/lib/assistant/voice';
import {
  shouldAutoSubmitVoiceTranscript,
  shouldContinueVoiceConversation,
  shouldContinueVoiceSession,
  shouldExpireWakeWordFollowup,
} from '@/lib/assistant/voiceConversation';

import { useAssistant } from '@/context/AssistantContext';
import {
  AssistantMockProvider,
  mockAssistantState,
} from './helpers/assistantContextMock';

const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
};

let mockRouteParams: Record<string, string> = {};
let mockWakeWordHandler: ((event?: { phrase?: string; confidence?: number; timestamp?: number; speechOnset?: boolean; energyDb?: number }) => void) | null = null;
let mockAudioRecorderState: { metering: number | undefined; isRecording: boolean } = {
  metering: undefined,
  isRecording: false,
};

const mockColors = {
  background: '#000',
  foreground: '#fff',
  mutedForeground: '#aaa',
  primary: '#00d9ff',
  primaryForeground: '#000',
  card: '#111',
  border: '#333',
  input: '#444',
  destructive: '#f44',
  destructiveForeground: '#fff',
  secondary: '#222',
};

const mockStreamAgenticReply = jest.fn(
  async (
    _text: string,
    _settings: unknown,
    _history: unknown,
    onChunk: (chunk: string) => void,
    _memoryContext?: string,
    _skillContext?: string,
    _pluginIds?: unknown,
    _attachments?: unknown,
    _onRouteStatus?: (status: { route: string; provider?: string }) => void,
  ) => {
    onChunk('মক উত্তর');
  },
);

const previousQuestion: ChatMessage = {
  id: 'u-previous',
  role: 'user',
  content: 'আগের প্রশ্ন',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const previousAnswer: ChatMessage = {
  id: 'a-previous',
  role: 'assistant',
  content: 'আগের উত্তর',
  createdAt: '2026-01-01T00:00:01.000Z',
};

const mockWakeWordLifecycle = {
  activate: jest.fn(() => 1),
  detach: jest.fn(),
  invalidate: jest.fn(() => 1),
  isCurrent: jest.fn(() => true),
  currentGeneration: jest.fn(() => 1),
  enqueue: jest.fn(async (task: () => Promise<unknown>) => task()),
  enqueueStop: jest.fn(async () => {}),
  start: jest.fn(async () => ({ status: 'skipped', reason: 'voice-session' })),
  cleanup: jest.fn(async () => {}),
};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-keyboard-controller', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) =>
      ReactModule.createElement(View, null, children),
  };
});

// Shared recorder stub so the recorded-fallback test can assert that the
// microphone was reopened through the recorded path after native dictation
// rejected the selected locale.
const mockAudioRecorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};

jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: { android: {} } },
  getRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => mockAudioRecorder,
  useAudioRecorderState: () => mockAudioRecorderState,
}));

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true })),
}));

jest.mock('@/lib/assistant/browserRecording', () => {
  const actual = jest.requireActual('@/lib/assistant/browserRecording');
  return {
    ...actual,
    // Default to unsupported so existing tests keep their native path.
    isBrowserRecordingSupported: jest.fn(() => false),
    startBrowserRecording: jest.fn(),
    blobToBase64: jest.fn(async () => ''),
  };
});

jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(async () => ''),
  deleteAsync: jest.fn(async () => {}),
  EncodingType: { Base64: 'base64' },
}));

jest.mock('@expo/vector-icons', () => ({
  Feather: () => null,
}));

jest.mock('@/components/BadboyLogo', () => ({
  BadboyLogo: () => null,
}));

jest.mock('@/hooks/useColors', () => ({
  useColors: () => mockColors,
}));

jest.mock('@/context/AssistantContext', () => require('./helpers/assistantContextMock'));

jest.mock('@/context/OwnerAuthContext', () => ({
  useOwnerAuth: () => ({ signOut: jest.fn(async () => {}) }),
}));

jest.mock('@/lib/assistant/api', () => ({
  streamAgenticReply: (...args: unknown[]) =>
    (mockStreamAgenticReply as (...a: unknown[]) => unknown)(...args),
  streamReply: jest.fn(async () => {}),
  deleteAttachment: jest.fn(async () => {}),
  searchAgentMemory: jest.fn(async () => []),
  uploadAgentAttachment: jest.fn(async () => ({
    id: 'attachment-1',
    name: 'notes.txt',
    mimeType: 'text/plain',
    size: 10,
  })),
  transcribeRecordedAudio: jest.fn(async () => ''),
  transcribeAudio: jest.fn(async () => ''),
}));

jest.mock('@/lib/assistant/voice', () => ({
  dictateOnce: jest.fn(() => () => {}),
  getVoiceErrorMessage: jest.fn(() => ''),
  getVoiceLanguageLabel: jest.fn((code: string) => code),
  isDictationAvailable: jest.fn(() => false),
  isSpeechActive: jest.fn(() => false),
  speak: jest.fn(() => true),
  stopSpeaking: jest.fn(async () => {}),
  shouldUseNativeAndroidDictation: jest.fn(() => false),
  shouldFallbackToRecordedDictation: jest.fn((errorType?: string) => errorType === 'language-not-supported'),
  shouldStopVoiceRecordingForSilence: jest.fn(() => false),
  toggleQuickVoiceLanguage: jest.fn((code: string) => code),
  updateVoiceRecordingLifecycle: jest.fn(),
  isVoiceActivityFrame: jest.fn(() => false),
  updateVoiceActivityWindow: jest.fn(),
}));

jest.mock('@/lib/assistant/voiceConversation', () => ({
  shouldAutoSubmitVoiceTranscript: jest.fn(() => false),
  shouldAutoSpeakTextReply: jest.fn(() => false),
  shouldContinueVoiceConversation: jest.fn(() => false),
  getWakeResumeDecision: jest.fn((mode: string | null, allowed: boolean) =>
    mode !== null ? 'session-active' : allowed ? 'resume' : 'disabled'),
  shouldContinueVoiceSession: jest.fn(() => false),
  shouldSpeakAssistantReply: jest.fn(() => false),
  shouldExpireWakeWordFollowup: jest.fn(() => false),
  VOICE_MAX_RECORDING_MS: 60_000,
  WAKE_WORD_FOLLOWUP_TIMEOUT_MS: 8_000,
  VOICE_STANDBY_NOTIFICATION_TEXT: '',
  getVoiceStandbyNotificationText: jest.fn(() => ''),
  isVoiceTranscriptEligibleForAutoSubmit: jest.fn(() => false),
  resolveVoiceSubmission: jest.fn((text: string) => ({ text, shouldSubmit: false })),
}));

jest.mock('@/lib/assistant/wakeWord', () => ({
  getOfflineWakeWordStatus: jest.fn(async () => ({ listening: false })),
  startOfflineWakeWord: jest.fn(async () => ({ state: 'listening' })),
  stopOfflineWakeWord: jest.fn(async () => {}),
  setWakeWordBargeInEnabled: jest.fn(),
  setWakeWordPlaybackActive: jest.fn(),
  subscribeToWakeWord: jest.fn((listener: (event?: { phrase?: string; confidence?: number; timestamp?: number; speechOnset?: boolean; energyDb?: number }) => void) => {
    mockWakeWordHandler = listener;
    return { remove: jest.fn() };
  }),
  subscribeToWakeWordStatus: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock('@/lib/assistant/wakeWordLifecycle', () => ({
  createWakeWordLifecycle: () => mockWakeWordLifecycle,
}));

jest.mock('@/lib/assistant/wakeWordRetry', () => ({
  runWakeWordRetry: jest.fn(async () => ({ status: 'cancelled', reason: 'disabled' })),
}));

jest.mock('@/lib/assistant/chatHistoryScroll', () => ({
  isNearLatestMessageList: jest.fn(() => true),
}));

jest.mock('@/lib/assistant/responsiveLayout', () => ({
  getResponsiveScale: jest.fn(() => 1),
  shouldUseCompactLayout: jest.fn(() => false),
}));

jest.mock('@/lib/assistant/keyboardBehavior', () => ({
  dismissKeyboardOnBack: jest.fn(() => false),
}));

jest.mock('@/lib/assistant/skillStorage', () => ({
  getActiveCustomSkillContext: jest.fn(async () => ''),
}));

jest.mock('@/lib/assistant/pluginStorage', () => ({
  loadEnabledPluginIds: jest.fn(async () => []),
}));

jest.mock('@/lib/assistant/developerModeSkill', () => ({
  getDeveloperModeSkillContext: jest.fn(() => ''),
}));

jest.mock('@/lib/assistant/streamChunkBuffer', () => ({
  createStreamChunkBuffer: (onChunk: (chunk: string) => void) => ({
    push: (chunk: string) => onChunk(chunk),
    flush: () => {},
  }),
}));

jest.mock('@/lib/assistant/chatLatencyMetrics', () => ({
  createChatLatencyTracker: () => ({
    markFirstUiUpdate: jest.fn(),
    markComplete: jest.fn(),
  }),
}));

jest.mock('@/lib/assistant/developerMemoryContext', () => ({
  buildDeveloperMemoryContext: jest.fn(async () => ''),
}));

jest.mock('@/lib/assistant/developerData', () => ({
  listDeveloperProjects: jest.fn(async () => []),
}));

jest.mock('@/lib/assistant/jarvis', () => ({
  isScreenAwarenessEnabled: jest.fn(() => true),
  openScreenAwarenessSettings: jest.fn(async () => {}),
  readVisibleScreenText: jest.fn(async () => ''),
  setFloatingAssistantStatus: jest.fn(async () => {}),
  showFloatingAssistant: jest.fn(async () => {}),
  subscribeToFloatingAssistantStop: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock('@/lib/assistant/screenContextCore', () => {
  const actual = jest.requireActual('@/lib/assistant/screenContextCore') as typeof import('@/lib/assistant/screenContextCore');
  return {
    ...actual,
    resolveScreenContextKeepPolicy: jest.fn(actual.resolveScreenContextKeepPolicy),
    normalizeVisibleScreenText: jest.fn(actual.normalizeVisibleScreenText),
    buildScreenContextDraft: jest.fn(actual.buildScreenContextDraft),
    appendScreenContextToDraft: jest.fn(actual.appendScreenContextToDraft),
  };
});

import ChatScreen from '@/app/(tabs)/index';

describe('ChatScreen UI', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = {};
    jest.mocked(isBrowserRecordingSupported).mockReturnValue(false);
    jest.mocked(blobToBase64).mockResolvedValue('');
    jest.mocked(transcribeAudio).mockResolvedValue('');
    jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
    jest.mocked(startBrowserRecording).mockReset();
    mockAudioRecorder.isRecording = false;
    mockAudioRecorder.uri = null;
    mockAudioRecorderState = { metering: undefined, isRecording: false };
    mockWakeWordHandler = null;
    mockAssistantState.lastExpertReviewDraft = '';
    mockAssistantState.settingsUpdates = [];
    mockStreamAgenticReply.mockImplementation(
      async (
        _text: string,
        _settings: unknown,
        _history: unknown,
        onChunk: (chunk: string) => void,
      ) => {
        onChunk('মক উত্তর');
      },
    );
  });

  // Full ChatScreen render + abort handling under coverage can exceed Jest's
  // default 5s budget on loaded CI runners; give this async integration test
  // an explicit CI-safe timeout instead of failing on timing.
  it('stops an active live voice session without reopening the microphone or restarting capture', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(transcribeRecordedAudio).mockResolvedValue('থামার আগের কথা');
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);
      mockAudioRecorder.record.mockClear();
      mockAudioRecorder.prepareToRecordAsync.mockClear();

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));
      expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন')).toBeOnTheScreen();

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
      await waitFor(() =>
        expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeOnTheScreen(),
      );
      // Give any stale timer/continuation a chance to reopen capture.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);
      expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
      expect(stopSpeaking).toHaveBeenCalled();
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: false,
      } as never);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('bubble deep link action=listen stops playback and starts listening', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      mockRouteParams = { action: 'listen' };
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(stopSpeaking).mockClear();
      mockRouter.replace.mockClear();
      mockAudioRecorder.record.mockClear();

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await waitFor(() => expect(stopSpeaking).toHaveBeenCalled());
      await waitFor(() =>
        expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন')).toBeOnTheScreen(),
      );
      expect(mockAudioRecorder.record).toHaveBeenCalled();
      expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)');
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: false } as never);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('voice transcript in main chat goes through the Jarvis router like typed text', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    const askSpy = jest.spyOn(jarvisClient, 'ask').mockResolvedValue({
      status: 'completed',
      reply: 'ভয়েস রাউটার উত্তর',
      skillId: 'web_information',
      skillName: 'Web & Information Gathering',
    });
    try {
      jest.mocked(shouldAutoSubmitVoiceTranscript).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('search the web for news');
      mockStreamAgenticReply.mockClear();
      mockAudioRecorder.record.mockClear();
      mockAudioRecorder.uri = 'file:///cache/main-voice-router.m4a';

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            autoSubmitVoice: true,
            onlineAI: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled());
      await fireEvent.press(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন'));

      await waitFor(() => expect(screen.getByText('ভয়েস রাউটার উত্তর')).toBeOnTheScreen());
      expect(askSpy).toHaveBeenCalledWith('search the web for news');
      expect(mockStreamAgenticReply).not.toHaveBeenCalled();
    } finally {
      askSpy.mockRestore();
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldAutoSubmitVoiceTranscript).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: false } as never);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('wake phrase during TTS with real onset stops playback and starts listening (barge-in)', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(isSpeechActive).mockReturnValue(true);
      jest.mocked(stopSpeaking).mockClear();
      mockAudioRecorder.record.mockClear();
      mockWakeWordHandler = null;

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            wakeWordEnabled: true,
            jarvisBargeIn: true,
            jarvisRecordingMode: false,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );
      await waitFor(() => expect(mockWakeWordHandler).toBeInstanceOf(Function));
      await act(async () => {
        mockWakeWordHandler?.({ phrase: 'hey-badboy', confidence: 0.9, timestamp: Date.now(), speechOnset: true, energyDb: -40 });
        await Promise.resolve();
      });
      await waitFor(() => expect(stopSpeaking).toHaveBeenCalled());
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled());
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: false } as never);
      jest.mocked(isSpeechActive).mockReturnValue(false);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it.each([
    ['no real speech onset', { jarvisRecordingMode: false }, { speechOnset: false, energyDb: -70 }],
    ['user recording/meeting mode on', { jarvisRecordingMode: true }, { speechOnset: true, energyDb: -40 }],
  ])('barge-in is suppressed with %s during TTS playback', async (_label, extraSettings, eventSignals) => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(isSpeechActive).mockReturnValue(true);
      jest.mocked(stopSpeaking).mockClear();
      mockAudioRecorder.record.mockClear();
      mockWakeWordHandler = null;

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            wakeWordEnabled: true,
            jarvisBargeIn: true,
            ...extraSettings,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );
      await waitFor(() => expect(mockWakeWordHandler).toBeInstanceOf(Function));
      await act(async () => {
        mockWakeWordHandler?.({ phrase: 'hey-badboy', confidence: 0.9, timestamp: Date.now(), ...eventSignals });
        await Promise.resolve();
      });
      expect(mockAudioRecorder.record).not.toHaveBeenCalled();
      expect(stopSpeaking).not.toHaveBeenCalled();
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: false } as never);
      jest.mocked(isSpeechActive).mockReturnValue(false);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('foreground listening loop starts in listening mode and stops when mode leaves listening', async () => {
    const originalOS = Platform.OS;
    const { AppState: RNAppState } = require('react-native') as typeof import('react-native');
    (Platform as { OS: string }).OS = 'android';
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    let jarvisModeValue: 'listening' | 'quiet' = 'listening';
    const getStateSpy = jest.spyOn(jarvisClient, 'getState').mockImplementation(async () => ({
      mode: jarvisModeValue,
      updatedAt: null,
    }));
    const appStateHandlers: Array<(state: string) => void> = [];
    const addEventListenerMock = RNAppState.addEventListener as unknown as jest.Mock;
    addEventListenerMock.mockImplementation(((
      _event: string,
      handler: (state: string) => void,
    ) => {
      appStateHandlers.push(handler);
      return { remove: jest.fn() };
    }) as never);
    (RNAppState as { currentState?: string }).currentState = 'active';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      mockAudioRecorder.record.mockClear();

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            jarvisForegroundListening: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );
      await waitFor(() =>
        expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন')).toBeOnTheScreen(),
      );
      expect(mockAudioRecorder.record).toHaveBeenCalled();

      jarvisModeValue = 'quiet';
      await act(async () => {
        appStateHandlers.forEach((handler) => handler('active'));
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeOnTheScreen(),
      );
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      getStateSpy.mockRestore();
      addEventListenerMock.mockImplementation(() => ({ remove: jest.fn() }));
      (RNAppState as { currentState?: unknown }).currentState = undefined;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: false } as never);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('main chat TTS uses the resolved Jarvis locale and pronunciation dictionary', async () => {
    const answer: ChatMessage = {
      id: 'a-locale',
      role: 'assistant',
      content: 'Badboy উত্তর',
      createdAt: '2026-01-01T00:00:01.000Z',
    };
    jest.mocked(speak).mockClear();
    await render(
      <AssistantMockProvider
        initialMessages={[previousQuestion, answer]}
        initialSettings={{
          voiceOutputEnabled: true,
          voiceLanguage: 'bn-BD',
          jarvisVoiceLanguage: 'en',
          pronunciationDictionary: { Badboy: 'ব্যাডবয়' },
        }}
      >
        <ChatScreen />
      </AssistantMockProvider>,
    );
    await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
    await waitFor(() => expect(jest.mocked(speak)).toHaveBeenCalled());
    const [spokenText, spokenLocale] = jest.mocked(speak).mock.calls.at(-1) as unknown[];
    expect(spokenText).toContain('ব্যাডবয়');
    expect(spokenText).not.toContain('Badboy');
    expect(spokenLocale).toBe('en-US');
  }, 15_000);

  it('typed chat in main chat tries the Jarvis router first and shows its reply', async () => {
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    const askSpy = jest.spyOn(jarvisClient, 'ask').mockResolvedValue({
      status: 'completed',
      reply: 'রাউটার উত্তর',
      skillId: 'web_information',
      skillName: 'Web & Information Gathering',
    });
    try {
      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: false, voiceInputEnabled: true, onlineAI: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );
      const input = screen.getByPlaceholderText(/Message Badboy|Badboy/);
      await fireEvent.changeText(input, 'search the web for news');
      // The composer send button uses the send label.
      const send = screen.getAllByLabelText(/Send|পাঠান/)[0];
      await fireEvent.press(send);
      await waitFor(() => expect(screen.getByText('রাউটার উত্তর')).toBeOnTheScreen());
      expect(askSpy).toHaveBeenCalledWith('search the web for news');
    } finally {
      askSpy.mockRestore();
    }
  }, 15_000);

  it('waits for a finishing voice turn before opening a new wake-word session', async () => {
    const originalOS = Platform.OS;
    let resolveTranscription!: (value: string) => void;
    const pendingTranscription = new Promise<string>((resolve) => {
      resolveTranscription = resolve;
    });
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(transcribeRecordedAudio).mockReturnValue(pendingTranscription);
      jest.mocked(updateVoiceRecordingLifecycle).mockReturnValue(true);
      jest.mocked(isVoiceActivityFrame).mockReturnValue(true);
      jest.mocked(updateVoiceActivityWindow).mockReturnValue({
        frameCount: 3,
        startedAt: Date.now() - 100,
        confirmed: true,
      });
      mockAudioRecorder.uri = 'file:///cache/voice-turn.m4a';
      mockAudioRecorder.record.mockClear();

      const renderScreen = () => (
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            wakeWordEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>
      );
      const view = await render(renderScreen());
      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));

      mockAudioRecorderState = { metering: -20, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      jest.mocked(isVoiceActivityFrame).mockReturnValue(false);
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReturnValue(true);
      mockAudioRecorderState = { metering: -60, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      await waitFor(() => expect(transcribeRecordedAudio).toHaveBeenCalledTimes(1));

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
      expect(mockWakeWordHandler).toBeInstanceOf(Function);
      await act(async () => {
        mockWakeWordHandler?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1);

      resolveTranscription('পুরোনো কণ্ঠ');
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(2));
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReset();
      jest.mocked(shouldContinueVoiceSession).mockReset();
      jest.mocked(shouldUseNativeAndroidDictation).mockReset();
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockReset().mockResolvedValue({ granted: false } as never);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
      jest.mocked(updateVoiceRecordingLifecycle).mockReset();
      jest.mocked(isVoiceActivityFrame).mockReset();
      jest.mocked(updateVoiceActivityWindow).mockReset();
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReset();
      mockAudioRecorderState = { metering: undefined, isRecording: false };
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('does not open a pending wake capture after voice consent is revoked', async () => {
    const originalOS = Platform.OS;
    let resolveTranscription!: (value: string) => void;
    const pendingTranscription = new Promise<string>((resolve) => {
      resolveTranscription = resolve;
    });
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceSession).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(transcribeRecordedAudio).mockReturnValue(pendingTranscription);
      jest.mocked(updateVoiceRecordingLifecycle).mockReturnValue(true);
      jest.mocked(isVoiceActivityFrame).mockReturnValue(true);
      jest.mocked(updateVoiceActivityWindow).mockReturnValue({
        frameCount: 3,
        startedAt: Date.now() - 100,
        confirmed: true,
      });
      mockAudioRecorder.uri = 'file:///cache/voice-turn-consent.m4a';
      mockAudioRecorder.record.mockClear();

      const renderScreen = () => (
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            wakeWordEnabled: true,
          }}
        >
          <CaptureAssistant />
          <ChatScreen />
        </AssistantMockProvider>
      );
      const view = await render(renderScreen());
      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));

      mockAudioRecorderState = { metering: -20, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      jest.mocked(isVoiceActivityFrame).mockReturnValue(false);
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReturnValue(true);
      mockAudioRecorderState = { metering: -60, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      await waitFor(() => expect(transcribeRecordedAudio).toHaveBeenCalledTimes(1));

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
      await act(async () => {
        mockWakeWordHandler?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        assistant!.updateSettings({ voiceProcessingConsent: false });
        await Promise.resolve();
      });

      resolveTranscription('পুরোনো কণ্ঠ');
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReset();
      jest.mocked(shouldContinueVoiceSession).mockReset();
      jest.mocked(shouldUseNativeAndroidDictation).mockReset();
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockReset().mockResolvedValue({ granted: false } as never);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
      jest.mocked(updateVoiceRecordingLifecycle).mockReset();
      jest.mocked(isVoiceActivityFrame).mockReset();
      jest.mocked(updateVoiceActivityWindow).mockReset();
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReset();
      mockAudioRecorderState = { metering: undefined, isRecording: false };
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('restarts live voice after consent is revoked during transcription and restored', async () => {
    const originalOS = Platform.OS;
    let resolveTranscription!: (value: string) => void;
    const pendingTranscription = new Promise<string>((resolve) => {
      resolveTranscription = resolve;
    });
    const recordingUri = 'file:///cache/voice-consent-transcription.m4a';
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      jest.mocked(transcribeRecordedAudio).mockReturnValue(pendingTranscription);
      jest.mocked(updateVoiceRecordingLifecycle).mockReturnValue(true);
      jest.mocked(isVoiceActivityFrame).mockReturnValue(true);
      jest.mocked(updateVoiceActivityWindow).mockReturnValue({
        frameCount: 3,
        startedAt: Date.now() - 100,
        confirmed: true,
      });
      mockAudioRecorder.uri = recordingUri;
      mockAudioRecorder.record.mockClear();

      const renderScreen = () => (
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <CaptureAssistant />
          <ChatScreen />
        </AssistantMockProvider>
      );
      const view = await render(renderScreen());
      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));

      mockAudioRecorderState = { metering: -20, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      jest.mocked(isVoiceActivityFrame).mockReturnValue(false);
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReturnValue(true);
      mockAudioRecorderState = { metering: -60, isRecording: true };
      await act(async () => view.rerender(renderScreen()));
      await waitFor(() => expect(transcribeRecordedAudio).toHaveBeenCalledTimes(1));

      jest.mocked(ExpoAudio.setAudioModeAsync).mockClear();
      await act(async () => {
        assistant!.updateSettings({ voiceProcessingConsent: false });
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(ExpoAudio.setAudioModeAsync).toHaveBeenCalledWith({ allowsRecording: false }),
      );

      // The cancelled transcription finishes later; it must not update the UI,
      // audio mode, or draft after the consent cancellation already handled it.
      jest.mocked(ExpoAudio.setAudioModeAsync).mockClear();
      await act(async () => {
        resolveTranscription('বাতিল হওয়া কণ্ঠ');
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(FileSystem.deleteAsync).toHaveBeenCalledWith(recordingUri, { idempotent: true }),
      );
      await waitFor(() =>
        expect(screen.getByLabelText('ভয়েস অন করুন')).toBeOnTheScreen(),
      );
      expect(ExpoAudio.setAudioModeAsync).not.toHaveBeenCalled();
      expect(screen.getByTestId('chat-input').props.value).toBe('');

      await act(async () => {
        assistant!.updateSettings({ voiceProcessingConsent: true });
        await Promise.resolve();
      });
      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(2));
      expect(ExpoAudio.setAudioModeAsync).toHaveBeenLastCalledWith({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      expect(ExpoAudio.setAudioModeAsync).toHaveBeenLastCalledWith({
        allowsRecording: true,
        playsInSilentMode: true,
      });
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReset();
      jest.mocked(shouldUseNativeAndroidDictation).mockReset();
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockReset().mockResolvedValue({ granted: false } as never);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
      jest.mocked(updateVoiceRecordingLifecycle).mockReset();
      jest.mocked(isVoiceActivityFrame).mockReset();
      jest.mocked(updateVoiceActivityWindow).mockReset();
      jest.mocked(shouldStopVoiceRecordingForSilence).mockReset();
      mockAudioRecorderState = { metering: undefined, isRecording: false };
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('deletes a wake follow-up clip if the session closes while the recorder is stopping', async () => {
    const originalOS = Platform.OS;
    let resolveRecorderStop!: () => void;
    const pendingRecorderStop = new Promise<void>((resolve) => {
      resolveRecorderStop = resolve;
    });
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(shouldExpireWakeWordFollowup).mockReturnValue(true);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as never);
      mockAudioRecorder.stop.mockReturnValueOnce(pendingRecorderStop);
      mockAudioRecorder.record.mockClear();

      await render(
        <AssistantMockProvider
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
            wakeWordEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      expect(mockWakeWordHandler).toBeInstanceOf(Function);
      await act(async () => {
        mockWakeWordHandler?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 8_100)));
      await waitFor(() => expect(mockAudioRecorder.stop).toHaveBeenCalledTimes(1));

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
      mockAudioRecorder.uri = 'file:///cache/wake-followup.m4a';
      await act(async () => {
        resolveRecorderStop();
        await Promise.resolve();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(FileSystem.deleteAsync).toHaveBeenCalledWith(
          'file:///cache/wake-followup.m4a',
          { idempotent: true },
        );
      });
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReset();
      jest.mocked(shouldUseNativeAndroidDictation).mockReset();
      jest.mocked(shouldExpireWakeWordFollowup).mockReset();
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockReset().mockResolvedValue({ granted: false } as never);
      mockAudioRecorder.stop.mockReset().mockResolvedValue(undefined);
      mockAudioRecorder.record.mockReset();
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 20_000);

  it('stops answer playback before starting the live voice microphone', async () => {
    const originalOS = Platform.OS;
    const callOrder: string[] = [];
    (Platform as { OS: string }).OS = 'android';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);
      mockAudioRecorder.record.mockClear();
      mockAudioRecorder.prepareToRecordAsync.mockClear();

      await render(
        <AssistantMockProvider
          initialMessages={[previousQuestion, previousAnswer]}
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
      await waitFor(() => expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen());
      jest.mocked(stopSpeaking).mockClear();
      jest.mocked(stopSpeaking).mockImplementation(() => { callOrder.push('stop'); });
      mockAudioRecorder.record.mockImplementation(() => { callOrder.push('record'); });

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalledTimes(1));

      expect(callOrder).toEqual(['stop', 'record']);
      await waitFor(() => expect(screen.getByLabelText('উত্তর পড়ে শুনুন')).toBeOnTheScreen());
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: false,
      } as never);
      jest.mocked(stopSpeaking).mockImplementation(async () => {});
      mockAudioRecorder.record.mockReset();
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('keeps an ongoing reply playing and the microphone closed when live voice permission is denied', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'এখন নয়')?.onPress?.();
    }) as never);
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: false,
        canAskAgain: true,
      } as never);
      jest.mocked(getVoiceErrorMessage).mockReturnValueOnce('মাইক্রোফোন অনুমতি ছাড়া লাইভ ভয়েস চালু করা যায়নি।');
      mockAudioRecorder.record.mockClear();
      mockAudioRecorder.prepareToRecordAsync.mockClear();

      await render(
        <AssistantMockProvider
          initialMessages={[previousQuestion, previousAnswer]}
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
      await waitFor(() => expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen());
      jest.mocked(stopSpeaking).mockClear();
      jest.mocked(ExpoAudio.setAudioModeAsync).mockClear();
      jest.mocked(ExpoAudio.requestRecordingPermissionsAsync).mockClear();

      await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
      await waitFor(() =>
        expect(screen.getByText('মাইক্রোফোন অনুমতি ছাড়া লাইভ ভয়েস চালু করা যায়নি।')).toBeOnTheScreen(),
      );

      expect(stopSpeaking).not.toHaveBeenCalled();
      expect(ExpoAudio.requestRecordingPermissionsAsync).not.toHaveBeenCalled();
      expect(ExpoAudio.setAudioModeAsync).not.toHaveBeenCalledWith(
        expect.objectContaining({ allowsRecording: true }),
      );
      expect(mockAudioRecorder.prepareToRecordAsync).not.toHaveBeenCalled();
      expect(mockAudioRecorder.record).not.toHaveBeenCalled();
      expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen();
      expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeOnTheScreen();
      expect(screen.queryByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন')).not.toBeOnTheScreen();
      expect(alertSpy).toHaveBeenCalled();
    } finally {
      alertSpy.mockRestore();
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: false,
      } as never);
      mockAudioRecorder.isRecording = false;
      mockAudioRecorder.uri = null;
    }
  }, 15_000);

  it('stops an active generation from the composer and keeps the partial answer', async () => {
    mockStreamAgenticReply.mockImplementationOnce(async (...args: unknown[]) => {
      const onChunk = args[3] as (chunk: string) => void;
      const signal = args[11] as AbortSignal;
      onChunk('আংশিক উত্তর');
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const abortError = new Error('Generation stopped.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'একটু থামাও');
    await fireEvent.press(screen.getByLabelText('পাঠান'));
    await waitFor(() => expect(screen.getByText('আংশিক উত্তর')).toBeOnTheScreen());
    await fireEvent.press(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন'));

    await waitFor(() =>
      expect(screen.queryByLabelText('উত্তর তৈরি বন্ধ করুন')).not.toBeOnTheScreen(),
    );
    expect(screen.getByText('আংশিক উত্তর')).toBeOnTheScreen();
    expect(screen.queryByText('Generation stopped.')).not.toBeOnTheScreen();
  }, 15_000);

  it('aborts an active stream and ignores late updates after starting a new chat', async () => {
    let abortObserved = false;
    mockStreamAgenticReply.mockImplementationOnce(async (...args: unknown[]) => {
      const onChunk = args[3] as (chunk: string) => void;
      const signal = args[11] as AbortSignal;
      onChunk('পুরোনো উত্তর');
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => { abortObserved = true; resolve(); }, { once: true });
      });
      onChunk('দেরিতে আসা অংশ');
      const abortError = new Error('Generation stopped.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'নতুন প্রশ্ন');
    await fireEvent.press(screen.getByLabelText('পাঠান'));
    await waitFor(() => expect(screen.getByText('পুরোনো উত্তর')).toBeOnTheScreen());

    await fireEvent.press(screen.getByLabelText('নতুন চ্যাট শুরু করুন'));
    await fireEvent.press(screen.getByText('নতুন চ্যাট শুরু'));

    await waitFor(() => {
      expect(abortObserved).toBe(true);
      expect(screen.getByText('Welcome to')).toBeOnTheScreen();
      expect(screen.queryByText('পুরোনো উত্তর')).not.toBeOnTheScreen();
      expect(screen.queryByText('দেরিতে আসা অংশ')).not.toBeOnTheScreen();
      expect(screen.queryByLabelText('উত্তর তৈরি বন্ধ করুন')).not.toBeOnTheScreen();
    });
  });

  it('aborts the active stream when Settings clears history through the provider', async () => {
    let abortObserved = false;
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    mockStreamAgenticReply.mockImplementationOnce(async (...args: unknown[]) => {
      const signal = args[11] as AbortSignal;
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => { abortObserved = true; resolve(); }, { once: true });
      });
      const abortError = new Error('Generation stopped.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <CaptureAssistant />
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));
    await waitFor(() => expect(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন')).toBeOnTheScreen());

    await act(async () => {
      await assistant!.clearChat();
    });

    await waitFor(() => {
      expect(abortObserved).toBe(true);
      expect(screen.getByText('Welcome to')).toBeOnTheScreen();
      expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
      expect(screen.queryByLabelText('উত্তর তৈরি বন্ধ করুন')).not.toBeOnTheScreen();
    });
  });

  it('does not restore deleted messages after a zero-part regenerate abort', async () => {
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    mockStreamAgenticReply.mockImplementationOnce(async (...args: unknown[]) => {
      const signal = args[11] as AbortSignal;
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const abortError = new Error('Generation stopped.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <CaptureAssistant />
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));
    await waitFor(() => expect(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন')).toBeOnTheScreen());
    // Simulate a concurrent history clear that only replaced messages (the
    // pre-set-epoch race Devin reported): the late abort must not put the old
    // transcript back.
    await act(async () => {
      assistant!.setMessages([]);
    });
    await fireEvent.press(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন'));

    await waitFor(() => {
      expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
      expect(screen.queryByText('আগের প্রশ্ন')).not.toBeOnTheScreen();
      expect(screen.getByText('Welcome to')).toBeOnTheScreen();
    });
  });

  it('shows the chat history save error from the assistant storage layer', async () => {
    await render(
      <AssistantMockProvider storageError="Chat history could not be saved on this device.">
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByText('Chat history could not be saved on this device.')).toBeOnTheScreen();
  });

  it('shares the whole conversation with real blank lines between messages', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction } as never);

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('চ্যাট অপশন খুলুন'));
    await fireEvent.press(screen.getByText('চ্যাট শেয়ার'));

    await waitFor(() =>
      expect(shareSpy).toHaveBeenCalledWith({
        message: 'আপনি: আগের প্রশ্ন\n\nBadboy AI: আগের উত্তর',
        title: 'Badboy AI চ্যাট',
      }),
    );
    shareSpy.mockRestore();
  });

  it('asks before regenerating when later messages would be discarded', async () => {
    const laterQuestion: ChatMessage = {
      id: 'u-later',
      role: 'user',
      content: 'পরের প্রশ্ন',
      createdAt: '2026-01-01T00:00:02.000Z',
    };
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'চালিয়ে যান')?.onPress?.();
    }) as never);

    await render(
      <AssistantMockProvider
        initialMessages={[previousQuestion, previousAnswer, laterQuestion]}
      >
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));

    await waitFor(() => {
      expect(screen.getByText('মক উত্তর')).toBeOnTheScreen();
      expect(screen.queryByText('পরের প্রশ্ন')).not.toBeOnTheScreen();
    });
    expect(alertSpy).toHaveBeenCalledWith(
      'উত্তর আবার তৈরি করবেন?',
      expect.any(String),
      expect.any(Array),
    );
    alertSpy.mockRestore();
  });

  it('keeps the previous answer until the regenerated stream has content', async () => {
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    mockStreamAgenticReply.mockImplementationOnce(async (...args: unknown[]) => {
      const onChunk = args[3] as (chunk: string) => void;
      const signal = args[11] as AbortSignal;
      // A whitespace-only chunk is not visible text; it must not replace the
      // old transcript in persistence.
      onChunk('\n');
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const abortError = new Error('Generation stopped.');
      abortError.name = 'AbortError';
      throw abortError;
    });

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <CaptureAssistant />
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));
    await waitFor(() => expect(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন')).toBeOnTheScreen());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    // Before visible content arrives the old transcript is still the persisted
    // state, so a reload during the wait restores the answer instead of a
    // blank one.
    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();
    expect(assistant!.messages.map((item) => item.id)).toEqual([
      previousQuestion.id,
      previousAnswer.id,
    ]);

    await fireEvent.press(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন'));
    await waitFor(() =>
      expect(screen.queryByLabelText('উত্তর তৈরি বন্ধ করুন')).not.toBeOnTheScreen(),
    );
    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();
  });

  it('restores the original answer when regeneration fails', async () => {
    mockStreamAgenticReply.mockRejectedValueOnce(new Error('নতুন উত্তর ব্যর্থ'));

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));

    await waitFor(() => expect(screen.getByText('নতুন উত্তর ব্যর্থ')).toBeOnTheScreen());
    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();
  });

  it('renders the composer, side menu and settings entry points', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByLabelText('আপনার প্রশ্ন')).toBeOnTheScreen();
    expect(screen.getByLabelText('সাইড মেনু খুলুন')).toBeOnTheScreen();
    expect(screen.getByLabelText('Settings')).toBeOnTheScreen();
    expect(screen.getByLabelText('ছবি বা ফাইল সংযুক্ত করুন')).toBeOnTheScreen();
  });

  it('sends a typed message and renders the streamed assistant reply', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'হ্যালো Badboy');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => {
      expect(screen.getByText('হ্যালো Badboy')).toBeOnTheScreen();
      expect(screen.getByText('মক উত্তর')).toBeOnTheScreen();
    });

    expect(mockStreamAgenticReply).toHaveBeenCalledWith(
      'হ্যালো Badboy',
      expect.anything(),
      expect.any(Array),
      expect.any(Function),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.any(Array),
      expect.any(Function),
      expect.any(Function),
      undefined,
      expect.anything(),
    );
  });

  it('sends the streamed answer to Expert Review and opens Settings', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'দয়া করে ব্যাখ্যা করো');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => screen.getByLabelText('Expert Review-এ পাঠান'));
    await fireEvent.press(screen.getByLabelText('Expert Review-এ পাঠান'));

    expect(mockAssistantState.lastExpertReviewDraft).toBe('মক উত্তর');
    expect(mockRouter.push).toHaveBeenCalledWith('/(tabs)/settings?section=developer');
  });

  it('shows a readable error and removes the placeholder when streaming fails', async () => {
    mockStreamAgenticReply.mockRejectedValueOnce(new Error('নেটওয়ার্ক সমস্যা'));

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'হ্যালো');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => {
      expect(screen.getByText('নেটওয়ার্ক সমস্যা')).toBeOnTheScreen();
      expect(screen.queryByText('Badboy ভাবছে…')).not.toBeOnTheScreen();
    });
  });

  it('regenerates an answer from the previous question', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('উত্তর আবার তৈরি করুন'));

    await waitFor(() => {
      expect(screen.getByText('মক উত্তর')).toBeOnTheScreen();
      expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
    });
    expect(mockStreamAgenticReply).toHaveBeenCalledWith(
      'আগের প্রশ্ন',
      expect.anything(),
      expect.any(Array),
      expect.any(Function),
      '',
      expect.any(String),
      expect.any(Array),
      expect.any(Array),
      expect.any(Function),
      expect.any(Function),
      undefined,
      expect.anything(),
    );
  });

  it('uploads and sends a picked attachment', async () => {
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///notes.txt',
          name: 'notes.txt',
          size: 12,
          mimeType: 'text/plain',
        },
      ],
    } as never);

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('ছবি বা ফাইল সংযুক্ত করুন'));
    await waitFor(() => expect(screen.getByText('notes.txt ×')).toBeOnTheScreen());

    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => expect(mockStreamAgenticReply).toHaveBeenCalled());
    expect(uploadAgentAttachment).toHaveBeenCalledWith(
      'file:///notes.txt',
      'notes.txt',
      'text/plain',
    );
    const lastCall = mockStreamAgenticReply.mock.calls.at(-1)! as unknown[];
    expect(lastCall[0]).toBe('');
    expect(lastCall[7]).toEqual([
      expect.objectContaining({
        reference: expect.objectContaining({ id: 'attachment-1', name: 'notes.txt' }),
      }),
    ]);
    await waitFor(() => {
      expect(screen.getByText('এই সংযুক্তিগুলো বিশ্লেষণ করো।')).toBeOnTheScreen();
      expect(screen.getByText('notes.txt')).toBeOnTheScreen();
    });
  });

  it('toggles a spoken answer between listen and stop', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
    await waitFor(() => expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen());

    await fireEvent.press(screen.getByLabelText('পড়া বন্ধ করুন'));
    await waitFor(() => expect(screen.getByLabelText('উত্তর পড়ে শুনুন')).toBeOnTheScreen());
    expect(stopSpeaking).toHaveBeenCalled();
  });

  it('keeps voice controls disabled until voice consent is granted', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByLabelText('ভয়েস অন করুন')).toBeDisabled();
    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeDisabled();
  });

  it('explains a denied microphone permission', async () => {
    jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValueOnce({
      granted: false,
      canAskAgain: true,
    } as never);
    jest.mocked(shouldContinueVoiceConversation).mockReturnValueOnce(true);
    jest
      .mocked(getVoiceErrorMessage)
      .mockReturnValueOnce(
        'মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। Settings থেকে Microphone অনুমতি সক্রিয় করুন।',
      );
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'অনুমতি দিন')?.onPress?.();
    }) as never);

    await render(
      <AssistantMockProvider initialSettings={{ voiceProcessingConsent: true }}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));

    await waitFor(() => {
      expect(
        screen.getByText(
          'মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি। Settings থেকে Microphone অনুমতি সক্রিয় করুন।',
        ),
      ).toBeOnTheScreen();
    });
    expect(alertSpy).toHaveBeenCalled();
  });

  it('retries a locale-rejected native dictation through recorded transcription', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const dictateMock = jest.mocked(dictateOnce);
    dictateMock.mockClear();
    mockAudioRecorder.record.mockClear();
    mockAudioRecorder.prepareToRecordAsync.mockClear();
    try {
      jest.mocked(isDictationAvailable).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(true);
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);

      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(dictateMock).toHaveBeenCalledTimes(1));
      expect(dictateMock.mock.calls[0][0]).toMatchObject({ lang: 'bn-BD' });

      // The native recognizer reports a locale/service rejection after its own
      // onDone teardown, which is exactly the order the real bridge uses.
      const nativeCallbacks = dictateMock.mock.calls[0][0];
      await act(async () => {
        nativeCallbacks.onDone?.();
        nativeCallbacks.onError?.('language-not-supported');
      });

      // The turn must continue through the recorded path and reopen only the
      // recorder, not show a language-not-supported error to the user.
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled(), {
        timeout: 3000,
      });
      expect(mockAudioRecorder.prepareToRecordAsync).toHaveBeenCalled();
      expect(getVoiceErrorMessage).not.toHaveBeenCalledWith('language-not-supported');
      expect(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন')).toBeOnTheScreen();
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      jest.mocked(isDictationAvailable).mockReturnValue(false);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: false,
      } as never);
    }
  });

  it('keeps a failed voice recording in cache and retries transcription without re-recording', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const recordingUri = 'file:///cache/voice-failed.m4a';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);
      mockAudioRecorder.uri = recordingUri;
      jest.mocked(transcribeRecordedAudio)
        .mockRejectedValueOnce(new Error('নেটওয়ার্ক সমস্যা'))
        .mockResolvedValueOnce('রিট্রাই করা কথা');

      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled());

      await fireEvent.press(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন'));
      await waitFor(() => {
        expect(screen.getByText('নেটওয়ার্ক সমস্যা')).toBeOnTheScreen();
        expect(screen.getByTestId('voice-retry')).toBeOnTheScreen();
      });
      expect(transcribeRecordedAudio).toHaveBeenCalledWith(recordingUri, 'bn-BD');
      expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(recordingUri, { idempotent: true });

      await fireEvent.press(screen.getByTestId('voice-retry'));
      await waitFor(() =>
        expect(screen.getByTestId('chat-input').props.value).toBe('রিট্রাই করা কথা'),
      );
      expect(transcribeRecordedAudio).toHaveBeenLastCalledWith(recordingUri, 'bn-BD');
      await waitFor(() => expect(screen.queryByTestId('voice-retry')).not.toBeOnTheScreen());
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(recordingUri, { idempotent: true });
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      mockAudioRecorder.uri = null;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
    }
  }, 15_000);

  it('discards a cached recording and never resends it after voice consent is revoked', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const recordingUri = 'file:///cache/voice-consent-revoked.m4a';
    let assistant: ReturnType<typeof useAssistant> | undefined;
    function CaptureAssistant() {
      assistant = useAssistant();
      return null;
    }
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);
      mockAudioRecorder.uri = recordingUri;
      jest.mocked(transcribeRecordedAudio).mockRejectedValueOnce(new Error('নেটওয়ার্ক সমস্যা'));

      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
        >
          <CaptureAssistant />
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled());
      await fireEvent.press(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন'));
      await waitFor(() => expect(screen.getByTestId('voice-retry')).toBeOnTheScreen());

      await act(async () => {
        assistant!.updateSettings({ voiceProcessingConsent: false });
      });

      await waitFor(() => {
        expect(screen.queryByTestId('voice-retry')).not.toBeOnTheScreen();
        expect(FileSystem.deleteAsync).toHaveBeenCalledWith(recordingUri, { idempotent: true });
      });
      expect(transcribeRecordedAudio).toHaveBeenCalledTimes(1);
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      mockAudioRecorder.uri = null;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
    }
  }, 15_000);

  it('keeps the recording retry control visible when playing an answer clears general errors', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const recordingUri = 'file:///cache/voice-retry-visible.m4a';
    try {
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(true);
      jest.mocked(shouldUseNativeAndroidDictation).mockReturnValue(false);
      jest.mocked(ExpoAudio.getRecordingPermissionsAsync).mockResolvedValue({
        granted: true,
      } as never);
      jest.mocked(speak).mockImplementation(() => true);
      mockAudioRecorder.uri = recordingUri;
      jest.mocked(transcribeRecordedAudio)
        .mockRejectedValueOnce(new Error('নেটওয়ার্ক সমস্যা'))
        .mockResolvedValueOnce('প্লেব্যাকের পর রিট্রাই');

      await render(
        <AssistantMockProvider
          initialMessages={[previousQuestion, previousAnswer]}
          initialSettings={{
            voiceProcessingConsent: true,
            voiceInputEnabled: true,
            voiceOutputEnabled: true,
          }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(mockAudioRecorder.record).toHaveBeenCalled());
      await fireEvent.press(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন'));
      await waitFor(() => {
        expect(screen.getByText('নেটওয়ার্ক সমস্যা')).toBeOnTheScreen();
        expect(screen.getByTestId('voice-retry')).toBeOnTheScreen();
      });

      await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
      await waitFor(() => expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen());

      expect(screen.getByTestId('voice-retry')).toBeOnTheScreen();
      expect(screen.getByText('নেটওয়ার্ক সমস্যা')).toBeOnTheScreen();

      await fireEvent.press(screen.getByTestId('voice-retry'));
      await waitFor(() =>
        expect(screen.getByTestId('chat-input').props.value).toBe('প্লেব্যাকের পর রিট্রাই'),
      );
      expect(transcribeRecordedAudio).toHaveBeenCalledTimes(2);
    } finally {
      (Platform as { OS: string }).OS = originalOS;
      mockAudioRecorder.uri = null;
      jest.mocked(shouldContinueVoiceConversation).mockReturnValue(false);
      jest.mocked(speak).mockImplementation(() => true);
      jest.mocked(transcribeRecordedAudio).mockReset().mockResolvedValue('');
    }
  }, 15_000);

  it('keeps the second answer stoppable after it replaces the first active playback', async () => {
    const secondAnswer: ChatMessage = {
      id: 'a-second',
      role: 'assistant',
      content: 'দ্বিতীয় উত্তর',
      createdAt: '2026-01-01T00:00:02.000Z',
    };
    let activeCallbacks: {
      onStopped?: () => void;
      onDone?: () => void;
      onError?: (error: unknown) => void;
    } | null = null;
    try {
      jest.mocked(speak).mockImplementation((_text, _lang, callbacks = {}) => {
        // Real speak() calls stopSpeaking(), which settles the previous utterance.
        activeCallbacks?.onStopped?.();
        activeCallbacks = callbacks;
        return true;
      });
      jest.mocked(stopSpeaking).mockImplementation(() => {
        const callbacks = activeCallbacks;
        activeCallbacks = null;
        callbacks?.onStopped?.();
      });

      await render(
        <AssistantMockProvider
          initialMessages={[previousQuestion, previousAnswer, secondAnswer]}
          initialSettings={{ voiceOutputEnabled: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getAllByLabelText('উত্তর পড়ে শুনুন')[0]);
      await waitFor(() => expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen());

      await fireEvent.press(screen.getByLabelText('উত্তর পড়ে শুনুন'));
      await waitFor(() => {
        expect(screen.getAllByLabelText('পড়া বন্ধ করুন')).toHaveLength(1);
        expect(screen.getAllByLabelText('উত্তর পড়ে শুনুন')).toHaveLength(1);
      });

      jest.mocked(stopSpeaking).mockClear();
      await fireEvent.press(screen.getByLabelText('পড়া বন্ধ করুন'));
      await waitFor(() =>
        expect(screen.getAllByLabelText('উত্তর পড়ে শুনুন')).toHaveLength(2),
      );
      expect(stopSpeaking).toHaveBeenCalled();
    } finally {
      jest.mocked(speak).mockImplementation(() => true);
      jest.mocked(stopSpeaking).mockImplementation(() => undefined);
    }
  });

  it('transcribes a Firefox-style recording into the composer', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      jest.mocked(isBrowserRecordingSupported).mockReturnValue(true);
      jest.mocked(blobToBase64).mockResolvedValue('cmVjb3JkZWQ=');
      jest.mocked(startBrowserRecording).mockReturnValue({
        result: Promise.resolve({
          blob: { size: 3 } as unknown as Blob,
          mimeType: 'audio/webm',
        }),
        stop: jest.fn(),
      });
      jest.mocked(transcribeAudio).mockResolvedValue('হ্যালো বিশ্ব');

      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));

      await waitFor(() =>
        expect(screen.getByTestId('chat-input').props.value).toBe('হ্যালো বিশ্ব'),
      );
      expect(blobToBase64).toHaveBeenCalled();
      expect(transcribeAudio).toHaveBeenCalledWith('cmVjb3JkZWQ=', 'webm', 'bn-BD');
    } finally {
      (Platform as { OS: string }).OS = originalOS;
    }
  });

  it('keeps the draft when a browser recording has no speech', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      jest.mocked(isBrowserRecordingSupported).mockReturnValue(true);
      jest.mocked(blobToBase64).mockResolvedValue('cmVjb3JkZWQ=');
      jest.mocked(startBrowserRecording).mockReturnValue({
        result: Promise.resolve({
          blob: { size: 3 } as unknown as Blob,
          mimeType: 'audio/webm',
        }),
        stop: jest.fn(),
      });
      jest.mocked(transcribeAudio).mockResolvedValue('   ');

      await render(
        <AssistantMockProvider
          initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
        >
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));

      await waitFor(() =>
        expect(screen.getByText('কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।')).toBeOnTheScreen(),
      );
      expect(screen.getByTestId('chat-input').props.value).toBe('');
    } finally {
      (Platform as { OS: string }).OS = originalOS;
    }
  });

  it('shows the welcome state before the first message', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByText('Welcome to')).toBeOnTheScreen();
    expect(screen.getByText(/Ask anything, explore ideas, get help/)).toBeOnTheScreen();
    expect(screen.getByLabelText('Open all Badboy AI tools')).toBeOnTheScreen();
  });

  it('shares an assistant answer through the native share sheet', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction } as never);

    await render(
      <AssistantMockProvider initialMessages={[previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('উত্তর শেয়ার করুন'));

    await waitFor(() =>
      expect(shareSpy).toHaveBeenCalledWith({
        message: 'আগের উত্তর',
        title: 'Badboy AI উত্তর',
      }),
    );
  });

  it('removes a pending attachment before sending', async () => {
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///notes.txt',
          name: 'notes.txt',
          size: 12,
          mimeType: 'text/plain',
        },
      ],
    } as never);

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('ছবি বা ফাইল সংযুক্ত করুন'));
    await waitFor(() => expect(screen.getByText('notes.txt ×')).toBeOnTheScreen());

    await fireEvent.press(screen.getByLabelText('notes.txt সরান'));

    await waitFor(() => expect(screen.queryByText('notes.txt ×')).not.toBeOnTheScreen());
    expect(deleteAttachment).toHaveBeenCalledWith('attachment-1');
  });

  it('shows the live chain provider in the thinking status while streaming', async () => {
    let releaseReply!: () => void;
    mockStreamAgenticReply.mockImplementationOnce(
      async (
        _text: string,
        _settings: unknown,
        _history: unknown,
        _onChunk: (chunk: string) => void,
        _memoryContext?: string,
        _skillContext?: string,
        _pluginIds?: unknown,
        _attachments?: unknown,
        onRouteStatus?: (status: { route: string; provider?: string }) => void,
      ) => {
        onRouteStatus?.({ route: 'worker', provider: 'Groq' });
        await new Promise<void>((resolve) => {
          releaseReply = resolve;
        });
      },
    );

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'ভাবছ কেন?');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => expect(screen.getByText('Badboy ভাবছে… (Groq)')).toBeOnTheScreen());
    releaseReply();
    await waitFor(() => expect(screen.queryByText('Badboy ভাবছে… (Groq)')).not.toBeOnTheScreen());
  });

  it('renders streamed chunks as they arrive', async () => {
    let releaseChunk!: () => void;
    mockStreamAgenticReply.mockImplementationOnce(
      async (
        _text: string,
        _settings: unknown,
        _history: unknown,
        onChunk: (chunk: string) => void,
      ) => {
        onChunk('প্রথম অংশ');
        await new Promise<void>((resolve) => {
          releaseChunk = resolve;
        });
        onChunk(' দ্বিতীয় অংশ');
      },
    );

    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'ধাপে ধাপে দেখাও');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => expect(screen.getByText('প্রথম অংশ')).toBeOnTheScreen());
    releaseChunk();
    await waitFor(() =>
      expect(screen.getByText('প্রথম অংশ দ্বিতীয় অংশ')).toBeOnTheScreen(),
    );
  });

  it('starts a new chat without a misleading confirmation when the conversation is empty', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('নতুন চ্যাট শুরু করুন'));

    expect(screen.queryByText(/নতুন চ্যাট শুরু করতে চাও/)).not.toBeOnTheScreen();
    expect(screen.queryByText('নতুন চ্যাট')).not.toBeOnTheScreen();
  });

  it('asks for confirmation before discarding an existing conversation', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('নতুন চ্যাট শুরু করুন'));

    expect(screen.getByText('নতুন চ্যাট')).toBeOnTheScreen();
    expect(screen.getByText(/নতুন চ্যাট শুরু করতে চাও/)).toBeOnTheScreen();
  });

  it('clears the chat only after the destructive confirmation', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'মুছে ফেলুন')?.onPress?.();
    }) as never);

    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('চ্যাট অপশন খুলুন'));
    await fireEvent.press(screen.getByText('চ্যাট মুছুন'));

    await waitFor(() => expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen());
    expect(screen.getByText('Welcome to')).toBeOnTheScreen();
    expect(alertSpy).toHaveBeenCalledWith(
      'চ্যাট ইতিহাস মুছবেন?',
      expect.any(String),
      expect.any(Array),
    );
  });

  it('enables voice controls when consent and voice input are on', async () => {
    await render(
      <AssistantMockProvider
        initialSettings={{ voiceProcessingConsent: true, voiceInputEnabled: true }}
      >
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByLabelText('ভয়েস অন করুন')).not.toBeDisabled();
    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).not.toBeDisabled();
  });

  it('exposes stable test ids for device E2E flows', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    expect(screen.getByTestId('chat-input')).toBeOnTheScreen();
    expect(screen.getByTestId('chat-attach')).toBeOnTheScreen();
    expect(screen.getByTestId('chat-message-list')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('chat-input'), 'hello');
    expect(screen.getByTestId('chat-send')).toBeOnTheScreen();
  });

  it('gives every exposed button an accessible name', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).toHaveAccessibleName();
    }
  });

  it('navigates to Settings from the side drawer', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('সাইড মেনু খুলুন'));
    expect(screen.getByText('সেটিংস')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('সেটিংস'));

    expect(mockRouter.push).toHaveBeenCalledWith('/(tabs)/settings');
    expect(screen.queryByText('সাহায্য ও অ্যাপের তথ্য')).not.toBeOnTheScreen();
  });

  it('filters the chat history modal by the search text', async () => {
    await render(
      <AssistantMockProvider initialMessages={[previousQuestion, previousAnswer]}>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('সাইড মেনু খুলুন'));
    await fireEvent.press(screen.getByText('চ্যাট খুঁজুন'));

    const search = screen.getByPlaceholderText('এই কথোপকথনে খুঁজুন...');
    expect(search).toBeOnTheScreen();
    expect(screen.getAllByText('আগের উত্তর')).toHaveLength(2);

    await fireEvent.changeText(search, 'নেই');
    expect(screen.getByText('কোনো মিল পাওয়া যায়নি।')).toBeOnTheScreen();
    expect(screen.getAllByText('আগের উত্তর')).toHaveLength(1);
  });

  it('inserts a tool label into the composer from the tools sheet', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('সব AI Tools খুলুন'));
    expect(screen.getByText('Badboy AI Tools')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Code Helper'));

    expect(screen.getByTestId('chat-input').props.value).toBe('Code Helper');
    expect(screen.queryByText('Badboy AI Tools')).not.toBeOnTheScreen();
  });

  it('persists a language change from the header', async () => {
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );

    await fireEvent.press(screen.getByLabelText('ভাষা পরিবর্তন করুন'));

    expect(mockAssistantState.settingsUpdates).toEqual([
      { voiceLanguage: expect.any(String) },
    ]);
  });

  it('prompts to open Accessibility settings when Read Current Screen is pressed while Screen Awareness is disabled', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const jarvisMock = jest.requireMock('@/lib/assistant/jarvis') as {
      isScreenAwarenessEnabled: jest.Mock;
      openScreenAwarenessSettings: jest.Mock;
      readVisibleScreenText: jest.Mock;
    };
    jarvisMock.isScreenAwarenessEnabled.mockReturnValue(false);
    const alertSpy = jest.spyOn(Alert, 'alert');

    try {
      await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('সব AI Tools খুলুন'));
      await fireEvent.press(screen.getByText('Read Current Screen'));

      expect(jarvisMock.readVisibleScreenText).not.toHaveBeenCalled();
      expect(alertSpy).toHaveBeenCalledWith(
        'Screen Awareness চালু নেই',
        expect.stringContaining('Badboy Screen Reader'),
        expect.arrayContaining([
          expect.objectContaining({ text: 'Settings খুলুন' }),
          expect.objectContaining({ text: 'বাতিল' }),
        ]),
      );
      const buttons = alertSpy.mock.calls.at(-1)?.[2] as Array<{ onPress?: () => void }>;
      buttons?.[0]?.onPress?.();
      expect(jarvisMock.openScreenAwarenessSettings).toHaveBeenCalledTimes(1);
    } finally {
      jarvisMock.isScreenAwarenessEnabled.mockReturnValue(true);
      alertSpy.mockRestore();
      (Platform as { OS: string }).OS = originalOS;
    }
  });

  it('reads current screen text into composer after closing the tools modal', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    jest.useFakeTimers();
    const jarvisMock = jest.requireMock('@/lib/assistant/jarvis') as {
      isScreenAwarenessEnabled: jest.Mock;
      readVisibleScreenText: jest.Mock;
    };
    jarvisMock.isScreenAwarenessEnabled.mockReturnValue(true);
    jarvisMock.readVisibleScreenText.mockResolvedValueOnce('Order #1234\nStatus: Shipped');

    try {
      await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('সব AI Tools খুলুন'));
      await fireEvent.press(screen.getByText('Read Current Screen'));
      expect(jarvisMock.readVisibleScreenText).not.toHaveBeenCalled();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(400);
      });
      await waitFor(() => {
        expect(jarvisMock.readVisibleScreenText).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('chat-input').props.value).toContain('Order #1234\nStatus: Shipped');
      });
    } finally {
      jest.useRealTimers();
      (Platform as { OS: string }).OS = originalOS;
    }
  });

  it('auto-sends captured screen text when Screen Context Auto-send is enabled', async () => {
    const originalOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    jest.useFakeTimers();
    const jarvisMock = jest.requireMock('@/lib/assistant/jarvis') as {
      isScreenAwarenessEnabled: jest.Mock;
      readVisibleScreenText: jest.Mock;
    };
    jarvisMock.isScreenAwarenessEnabled.mockReturnValue(true);
    jarvisMock.readVisibleScreenText.mockResolvedValueOnce('Order #9876\nStatus: Delivered');
    mockStreamAgenticReply.mockClear();

    try {
      await render(
        <AssistantMockProvider initialSettings={{ screenContextAutoSend: true }}>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.press(screen.getByLabelText('সব AI Tools খুলুন'));
      await fireEvent.press(screen.getByText('Read Current Screen'));

      await act(async () => {
        await jest.advanceTimersByTimeAsync(400);
      });
      await waitFor(() => {
        expect(mockStreamAgenticReply).toHaveBeenCalledWith(
          expect.stringContaining('Order #9876\nStatus: Delivered'),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          undefined,
          expect.anything(),
        );
        // Auto-sent text must not also remain sitting in the composer.
        expect(screen.getByTestId('chat-input').props.value).not.toContain('Order #9876');
      });
    } finally {
      jest.useRealTimers();
      (Platform as { OS: string }).OS = originalOS;
    }
  });

  it('deep-link screen context without type is dropped with a warning (fail loud)', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockRouteParams = { screen_context: 'dropped-no-type-text' };
      await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('dropping deep-link context'));
      expect(screen.getByTestId('chat-input').props.value).not.toContain('dropped-no-type-text');
      expect(mockRouter.replace).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('deep-link screen context with invalid type is dropped with a warning (fail loud)', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockRouteParams = { screen_context: 'dropped-invalid-type-text', screen_context_type: 'foo' };
      await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('dropping deep-link context'));
      expect(screen.getByTestId('chat-input').props.value).not.toContain('dropped-invalid-type-text');
      expect(mockRouter.replace).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('deep-link multi provenance applies tail keep policy', async () => {
    const coreMock = jest.requireMock('@/lib/assistant/screenContextCore') as {
      buildScreenContextDraft: jest.Mock;
    };
    mockRouteParams = { screen_context: 'oldest capture\nnewest capture state', screen_context_type: 'multi' };
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );
    expect(coreMock.buildScreenContextDraft).toHaveBeenCalledWith(
      'oldest capture\nnewest capture state',
      4000,
      { keep: 'tail' },
    );
    expect(screen.getByTestId('chat-input').props.value).toContain('newest capture state');
  });

  it('deep-link single provenance applies head keep policy', async () => {
    const coreMock = jest.requireMock('@/lib/assistant/screenContextCore') as {
      buildScreenContextDraft: jest.Mock;
    };
    mockRouteParams = { screen_context: 'single snapshot title\nbody line', screen_context_type: 'single' };
    await render(
      <AssistantMockProvider>
        <ChatScreen />
      </AssistantMockProvider>,
    );
    expect(coreMock.buildScreenContextDraft).toHaveBeenCalledWith(
      'single snapshot title\nbody line',
      4000,
      { keep: 'head' },
    );
    expect(screen.getByTestId('chat-input').props.value).toContain('single snapshot title');
  });

  it('single provenance + append option applies head keep policy (regression)', async () => {
    const coreMock = jest.requireMock('@/lib/assistant/screenContextCore') as {
      appendScreenContextToDraft: jest.Mock;
    };
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'শেষে যোগ করুন')?.onPress?.();
    }) as never);

    try {
      const existingDraft = 'u'.repeat(3_500);
      const rawContext = `HEAD_KEEP_${'x'.repeat(500)}_TAIL_CLIP`;
      const screenView = await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.changeText(screen.getByTestId('chat-input'), existingDraft);

      mockRouteParams = { screen_context: rawContext, screen_context_type: 'single' };
      await screenView.rerender(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledWith(
          'আগে থেকেই লেখা আছে',
          expect.any(String),
          expect.any(Array),
        );
      });
      expect(coreMock.appendScreenContextToDraft).toHaveBeenCalledWith(
        existingDraft,
        rawContext,
        4000,
        'head',
      );
      const nextValue = screen.getByTestId('chat-input').props.value as string;
      expect(nextValue.length).toBeLessThanOrEqual(4000);
      expect(nextValue.startsWith(`${existingDraft}\n\n`)).toBe(true);
      expect(nextValue).toContain('HEAD_KEEP');
      expect(nextValue).not.toContain('TAIL_CLIP');
    } finally {
      alertSpy.mockRestore();
    }
  });

  it('multi provenance + append option applies tail keep policy (regression)', async () => {
    const coreMock = jest.requireMock('@/lib/assistant/screenContextCore') as {
      appendScreenContextToDraft: jest.Mock;
    };
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(((
      _title: string,
      _message?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      buttons?.find((button) => button.text === 'শেষে যোগ করুন')?.onPress?.();
    }) as never);

    try {
      const existingDraft = 'u'.repeat(3_500);
      const rawContext = `HEAD_CLIP_${'x'.repeat(500)}_TAIL_KEEP`;
      const screenView = await render(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await fireEvent.changeText(screen.getByTestId('chat-input'), existingDraft);

      mockRouteParams = { screen_context: rawContext, screen_context_type: 'multi' };
      await screenView.rerender(
        <AssistantMockProvider>
          <ChatScreen />
        </AssistantMockProvider>,
      );

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledWith(
          'আগে থেকেই লেখা আছে',
          expect.any(String),
          expect.any(Array),
        );
      });
      expect(coreMock.appendScreenContextToDraft).toHaveBeenCalledWith(
        existingDraft,
        rawContext,
        4000,
        'tail',
      );
      const nextValue = screen.getByTestId('chat-input').props.value as string;
      expect(nextValue.length).toBeLessThanOrEqual(4000);
      expect(nextValue.startsWith(`${existingDraft}\n\n`)).toBe(true);
      expect(nextValue).toContain('TAIL_KEEP');
      expect(nextValue).not.toContain('HEAD_CLIP');
    } finally {
      alertSpy.mockRestore();
    }
  });
});
