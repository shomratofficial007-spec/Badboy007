import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import React from 'react';

import DeveloperChatScreen from '@/app/developer-chat';

const mockThread = {
  id: 'dev-1',
  title: 'আগের ডেভেলপার চ্যাট',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:01.000Z',
  messages: [
    { id: 'm1', role: 'user' as const, content: 'আগের ডেভেলপার বার্তা', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'm2', role: 'assistant' as const, content: 'আগের ডেভেলপার উত্তর', createdAt: '2026-01-01T00:00:01.000Z' },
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
const mockDeleteThread = jest.fn(async () => undefined);
const mockSaveThread = jest.fn(async (thread: unknown) => thread);
const mockStreamAgenticReply = jest.fn(async (_text: string, _settings: unknown, _history: unknown, onChunk: (chunk: string) => void) => {
  onChunk('ডেভেলপার উত্তর');
});

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => false }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/context/AssistantContext', () => ({
  useAssistant: () => ({
    ready: true,
    settings: { developerMode: true, theme: 'neon', onlineAI: true, personality: 'helpful' },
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
jest.mock('@/lib/assistant/api', () => ({
  streamAgenticReply: (...args: unknown[]) => mockStreamAgenticReply(...(args as never[])),
  searchAgentMemory: jest.fn(async () => []),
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
  subscribeToTerminalLogs: jest.fn(() => ({ remove: jest.fn() })),
  openTerminalBatteryOptimizationSettings: jest.fn(async () => true),
  getTerminalLocalToken: jest.fn(() => null),
  TERMINAL_HTTP_BASE_URL: 'http://127.0.0.1:3000',
}));
jest.mock('@/lib/assistant/terminalJobPoller', () => ({
  startDefaultTerminalJobPolling: jest.fn(() => ({ stop: jest.fn() })),
}));
jest.mock('expo-device', () => ({ osVersion: '15' }), { virtual: true });

describe('DeveloperChatScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
    expect(screen.getByText(/ইঞ্জিন স্ট্যাটাস:/)).toBeOnTheScreen();
    expect(await screen.findByText('আগের ডেভেলপার বার্তা')).toBeOnTheScreen();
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
  });

  it('sends through the existing developer reply path and saves to the developer thread', async () => {
    await render(<DeveloperChatScreen />);
    await screen.findByText('আগের ডেভেলপার বার্তা');

    await fireEvent.changeText(screen.getByPlaceholderText('ডেভেলপার বার্তা লিখুন...'), 'একটা কাজ করো');
    await fireEvent.press(screen.getByLabelText('বার্তা পাঠান'));

    await waitFor(() => expect(mockStreamAgenticReply).toHaveBeenCalled());
    const [, usedSettings] = mockStreamAgenticReply.mock.calls[0] as unknown[];
    expect((usedSettings as { developerMode: boolean }).developerMode).toBe(true);
    expect(await screen.findByText('ডেভেলপার উত্তর')).toBeOnTheScreen();
    await waitFor(() => expect(mockSaveThread).toHaveBeenCalled());
  });
});
