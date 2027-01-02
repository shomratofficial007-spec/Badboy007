import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import React from 'react';

import DeveloperChatScreen from '@/app/developer-chat';
import { dictateOnce, speak, stopSpeaking } from '@/lib/assistant/voice';

const mockThread = {
  id: 'dev-1',
  title: 'আগের ডেভেলপার চ্যাট',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:01.000Z',
  messages: [
    { id: 'm1', role: 'user' as const, content: 'আগের ডেভেলপার বার্তা', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'm2', role: 'assistant' as const, content: 'আগের ডেভেলপার উত্তর', createdAt: '2026-01-01T00:00:01.000Z' },
    { id: 'm3', role: 'assistant' as const, content: 'দ্বিতীয় ডেভেলপার উত্তর', createdAt: '2026-01-01T00:00:02.000Z' },
  ],
};

const mockUpdateSettings = jest.fn();
const mockPush = jest.fn();
const mockCreateThread = jest.fn(async () => ({
  id: 'dev-2',
  title: 'নতুন ডেভেলপার চ্যাট',
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  messages: [],
}));
const mockDeleteThread = jest.fn(async (_id: string) => undefined);
const mockSaveThread = jest.fn(async (thread: unknown) => thread);
const mockStreamAgenticReply = jest.fn(async (...args: unknown[]) => {
  const onChunk = args[3] as (chunk: string) => void;
  onChunk('ডেভেলপার উত্তর');
});

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => false }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let mockDeveloperSettings: Record<string, unknown> = {
  developerMode: true,
  theme: 'neon',
  onlineAI: true,
  personality: 'helpful',
  voiceOutputEnabled: true,
  voiceLanguage: 'bn-BD',
};

jest.mock('@/context/AssistantContext', () => ({
  useAssistant: () => ({
    ready: true,
    settings: mockDeveloperSettings,
    updateSettings: mockUpdateSettings,
    setExpertReviewDraft: jest.fn(),
  }),
}));
jest.mock('@/hooks/useColors', () => ({
  useColors: () => ({
    primary: '#00d9ff', primaryForeground: '#000', background: '#000', card: '#111',
    border: '#333', foreground: '#fff', mutedForeground: '#aaa', secondary: '#222',
    destructive: '#f00', input: '#333', radius: 14,
  }),
}));
let mockTerminalLogEmit: ((text: string) => void) | null = null;

jest.mock('@/lib/assistant/api', () => ({
  streamAgenticReply: (...args: unknown[]) => mockStreamAgenticReply(...args),
  searchAgentMemory: jest.fn(async () => []),
  uploadAgentAttachment: jest.fn(async () => ({ id: 'att-1', name: 'file.txt', mimeType: 'text/plain', size: 10 })),
  deleteAttachment: jest.fn(async () => undefined),
}));
let mockDictateOptions: {
  lang?: string;
  onTranscript?: (transcript: string, isFinal: boolean) => void;
  onDone?: () => void;
  onError?: (errorType: string) => void;
} | null = null;

jest.mock('@/lib/assistant/voice', () => ({
  speak: jest.fn(() => true),
  stopSpeaking: jest.fn(),
  dictateOnce: jest.fn((options: NonNullable<typeof mockDictateOptions>) => {
    mockDictateOptions = options;
    return () => undefined;
  }),
  getVoiceErrorMessage: jest.fn((errorType: string) => errorType),
}));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));
jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(async () => ''),
  getInfoAsync: jest.fn(async () => ({ size: 10 })),
  EncodingType: { Base64: 'base64' },
}));
jest.mock('@/lib/assistant/developerData', () => ({
  listDeveloperProjects: jest.fn(async () => []),
}));
jest.mock('@/lib/assistant/developerChatStorage', () => ({
  loadDeveloperThreads: jest.fn(async () => [mockThread]),
  createDeveloperThread: () => mockCreateThread(),
  deleteDeveloperThread: (id: string) => mockDeleteThread(id),
  saveDeveloperThread: (thread: unknown) => mockSaveThread(thread),
}));
jest.mock('@/lib/assistant/terminalEngine', () => ({
  getTerminalEngineStatus: jest.fn(async () => ({ wakeWordRunning: false, terminalRunning: false, state: 'stopped' })),
  getTerminalTotalRamBytes: jest.fn(() => 8 * 1024 * 1024 * 1024),
  isTerminalNodeAvailable: jest.fn(() => false),
  startTerminalEngine: jest.fn(async () => ({ wakeWordRunning: false, terminalRunning: true, state: 'starting' })),
  stopTerminalEngine: jest.fn(async () => ({ wakeWordRunning: false, terminalRunning: false, state: 'stopped' })),
  subscribeToTerminalLogs: jest.fn((callback: (text: string) => void) => {
    mockTerminalLogEmit = callback;
    return { remove: jest.fn() };
  }),
  openTerminalBatteryOptimizationSettings: jest.fn(async () => true),
  getTerminalLocalToken: jest.fn(() => null),
  subscribeToTerminalStatus: jest.fn(() => ({ remove: jest.fn() })),
  TERMINAL_HTTP_BASE_URL: 'http://127.0.0.1:3000',
}));
jest.mock('@/lib/assistant/terminalJobPoller', () => ({
  startDefaultTerminalJobPolling: jest.fn(() => ({ stop: jest.fn() })),
}));
jest.mock('expo-device', () => ({ osVersion: '15' }), { virtual: true });

describe('DeveloperChatScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDictateOptions = null;
    mockDeveloperSettings = {
      developerMode: true,
      theme: 'neon',
      onlineAI: true,
      personality: 'helpful',
      voiceOutputEnabled: true,
      voiceLanguage: 'bn-BD',
    };
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const destructive = buttons?.find((button) => button.style === 'destructive');
      destructive?.onPress?.();
    });
  });

  it('shows the Developer Chat header, actions, engine card and active thread messages', async () => {
    await render(<DeveloperChatScreen />);

    expect(await screen.findByText('Developer Chat')).toBeOnTheScreen();
    expect(screen.getByLabelText('নতুন চ্যাট D')).toBeOnTheScreen();
    expect(screen.getByLabelText('চ্যাট স্টোরি D')).toBeOnTheScreen();
    // Conversation view: with a thread active the setup controls (mode switch
    // + full engine card) move out of the way so the chat body fills the
    // screen; the card text must not be on screen in this view.
    expect(screen.queryByText(/ইঞ্জিন স্ট্যাটাস:/)).not.toBeOnTheScreen();
    expect(await screen.findByText('আগের ডেভেলপার বার্তা')).toBeOnTheScreen();
  });

  it('shows live terminal output in the pinned strip above the conversation', async () => {
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার বার্তা');

    mockTerminalLogEmit?.('> npm test');
    expect(await screen.findByText(/npm test/)).toBeOnTheScreen();
    expect(screen.getByText(/1 lines/)).toBeOnTheScreen();
  });

  it('opens the separate story list and deletes a developer thread after confirmation', async () => {
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার বার্তা');

    await fireEvent.press(screen.getByLabelText('চ্যাট স্টোরি D'));
    expect(await screen.findByText('আগের ডেভেলপার চ্যাট')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('মুছুন: আগের ডেভেলপার চ্যাট'));
    await waitFor(() => expect(mockDeleteThread).toHaveBeenCalledWith('dev-1'));
  });

  it('creates a new D chat from the new chat button', async () => {
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার বার্তা');

    await fireEvent.press(screen.getByLabelText('নতুন চ্যাট D'));
    await waitFor(() => expect(mockCreateThread).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('নতুন ডেভেলপার চ্যাট')).toBeOnTheScreen();
  });

  it('sends through the existing developer reply path and saves to the developer thread', async () => {
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার বার্তা');

    await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'একটা কাজ করো');
    await fireEvent.press(screen.getByLabelText('পাঠান'));

    await waitFor(() => expect(mockStreamAgenticReply).toHaveBeenCalled());
    const [, usedSettings] = mockStreamAgenticReply.mock.calls[0] as unknown[];
    expect((usedSettings as { developerMode: boolean }).developerMode).toBe(true);
    expect(await screen.findByText('ডেভেলপার উত্তর')).toBeOnTheScreen();
    await waitFor(() => expect(mockSaveThread).toHaveBeenCalled());
  });

  it('runs the Jarvis answer router first for typed text and skips chat on a routed reply', async () => {
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    const askSpy = jest.spyOn(jarvisClient, 'ask').mockResolvedValue({
      status: 'completed',
      reply: 'রাউটার ডেভ উত্তর',
      skillId: 'web_information',
      skillName: 'Web & Information Gathering',
    });
    try {
      await render(<DeveloperChatScreen />);
      await screen.findByText('আগের ডেভেলপার বার্তা');

      await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'search the web for news');
      await fireEvent.press(screen.getByLabelText('পাঠান'));

      await waitFor(() => expect(screen.getByText('রাউটার ডেভ উত্তর')).toBeOnTheScreen());
      expect(askSpy).toHaveBeenCalledWith('search the web for news');
      expect(mockStreamAgenticReply).not.toHaveBeenCalled();
    } finally {
      askSpy.mockRestore();
    }
  });

  it('falls back to the developer chat pipeline when the router returns no_route', async () => {
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    const askSpy = jest.spyOn(jarvisClient, 'ask').mockResolvedValue({ status: 'no_route', reply: '' });
    try {
      await render(<DeveloperChatScreen />);
      await screen.findByText('আগের ডেভেলপার বার্তা');

      await fireEvent.changeText(screen.getByLabelText('আপনার প্রশ্ন'), 'একটা কাজ করো');
      await fireEvent.press(screen.getByLabelText('পাঠান'));

      await waitFor(() => expect(mockStreamAgenticReply).toHaveBeenCalled());
      expect(await screen.findByText('ডেভেলপার উত্তর')).toBeOnTheScreen();
    } finally {
      askSpy.mockRestore();
    }
  });

  it('voice transcript in Developer Chat uses the Jarvis locale and unified router (approval reply only shown)', async () => {
    mockDeveloperSettings = {
      ...mockDeveloperSettings,
      voiceInputEnabled: true,
      voiceProcessingConsent: true,
      jarvisVoiceLanguage: 'en',
      voiceLanguage: 'bn-BD',
    };
    const { jarvisClient } = require('@/lib/assistant/jarvisMode') as typeof import('@/lib/assistant/jarvisMode');
    const askSpy = jest.spyOn(jarvisClient, 'ask').mockResolvedValue({
      status: 'needs_approval',
      reply: 'Owner & user অনুমোদন প্রয়োজন',
      skillId: 'web_information',
      skillName: 'Web & Information Gathering',
    });
    try {
      await render(<DeveloperChatScreen />);
      await screen.findByText('আগের ডেভেলপার বার্তা');

      await fireEvent.press(screen.getByLabelText('ভয়েস অন করুন'));
      await waitFor(() => expect(mockDictateOptions).not.toBeNull());
      expect(mockDictateOptions?.lang).toBe('en-US');

      const { act } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
      await act(async () => {
        mockDictateOptions?.onTranscript?.('search the web for news', true);
      });
      await fireEvent.press(screen.getByLabelText('পাঠান'));

      await waitFor(() => expect(screen.getByText('Owner & user অনুমোদন প্রয়োজন')).toBeOnTheScreen());
      expect(askSpy).toHaveBeenCalledWith('search the web for news');
      expect(mockStreamAgenticReply).not.toHaveBeenCalled();
      expect(jest.mocked(dictateOnce)).toHaveBeenCalled();
    } finally {
      askSpy.mockRestore();
    }
  });

  it('Developer Chat TTS uses resolved Jarvis locale and pronunciation dictionary', async () => {
    mockDeveloperSettings = {
      ...mockDeveloperSettings,
      voiceLanguage: 'bn-BD',
      jarvisVoiceLanguage: 'hi',
      pronunciationDictionary: { 'আগের': 'পূর্বের' },
    };
    jest.mocked(speak).mockClear();
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার উত্তর');

    await fireEvent.press(screen.getAllByLabelText('উত্তর পড়ে শুনুন')[0]);
    await waitFor(() => expect(jest.mocked(speak)).toHaveBeenCalled());
    const [spokenText, spokenLocale] = jest.mocked(speak).mock.calls.at(-1) as unknown[];
    expect(spokenText).toContain('পূর্বের');
    expect(spokenText).not.toContain('আগের ডেভেলপার উত্তর');
    expect(spokenLocale).toBe('hi-IN');
  });

  it('keeps the second answer stoppable after it replaces the first active playback', async () => {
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

      await render(<DeveloperChatScreen />);
      await screen.findByText('আগের ডেভেলপার উত্তর');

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
});
