import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { AppState } from 'react-native';

import JarvisAlertBanner from '@/components/JarvisAlertBanner';
import { resetJarvisAlertDeliveryState } from '@/lib/assistant/jarvisAlertDelivery';
import { requestOwnerJson } from '@/lib/assistant/ownerJsonRequest';

const mockPush = jest.fn();
const mockSpeak = jest.fn((..._args: unknown[]) => true);
let mockAssistantSettings: Record<string, unknown> = {};

jest.mock('@/context/AssistantContext', () => ({
  useAssistant: () => ({ settings: mockAssistantSettings }),
}));
jest.mock('@/lib/assistant/voice', () => ({
  speak: (...args: unknown[]) => mockSpeak(...args),
  stopSpeaking: jest.fn(),
  isSpeechActive: jest.fn(() => false),
}));

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/context/OwnerAuthContext', () => ({
  useOwnerAuth: () => ({ ready: true, authenticated: true }),
}));
jest.mock('@/lib/assistant/ownerJsonRequest', () => ({
  requestOwnerJson: jest.fn(),
  apiUrl: jest.fn(() => 'https://example.invalid/api'),
}));

const mockedRequest = requestOwnerJson as unknown as jest.Mock;

type Handler = Record<string, unknown>;

function respondWith(handlers: Handler) {
  mockedRequest.mockImplementation(async (path: string, method: string, body?: Record<string, unknown>) => {
    const key = `${method} ${path}`;
    const value = handlers[key];
    if (typeof value === 'function') return (value as (arg?: Record<string, unknown>) => unknown)(body);
    if (value instanceof Error) throw value;
    if (value === undefined) throw new Error(`unexpected call ${key}`);
    return value;
  });
}

function callsTo(path: string, method: string): number {
  return mockedRequest.mock.calls.filter((call) => call[0] === path && call[1] === method).length;
}

const DUE_ALERT = {
  id: 'a1',
  kind: 'deadline_soon',
  payload: { title: 'Sponsor reply due', at: '2027-01-02T18:00:00.000Z' },
  createdAt: '2027-01-01T10:00:00.000Z',
  notBefore: '2027-01-01T18:00:00.000Z',
};

describe('JarvisAlertBanner', () => {
  beforeEach(() => {
    resetJarvisAlertDeliveryState();
    mockPush.mockClear();
    mockSpeak.mockClear();
    mockedRequest.mockClear();
    mockAssistantSettings = {
      voiceOutputEnabled: true,
      jarvisSpeakAlerts: true,
      jarvisVoiceLanguage: 'auto',
      voiceLanguage: 'bn-BD',
      voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
      jarvisRecordingMode: false,
      pronunciationDictionary: {},
    };
    (AppState.addEventListener as unknown as jest.Mock).mockImplementation(() => ({
      remove: jest.fn(),
    }));
  });

  it('shows a due proactive alert over the current screen and dismisses it on the Worker', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/alerts/pending': { alerts: [DUE_ALERT], deliveredNow: 1, scheduled: 0 },
      'POST /jarvis/alerts/a1/dismiss': { id: 'a1', dismissed: true },
    });

    await render(<JarvisAlertBanner />);

    await waitFor(() => expect(screen.getByText('Sponsor reply due')).toBeOnTheScreen());
    expect(screen.getByText('Deadline soon')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('Dismiss Jarvis banner alert'));
    await waitFor(() => expect(screen.queryByText('Sponsor reply due')).toBeNull());
    expect(mockedRequest).toHaveBeenCalledWith('/jarvis/alerts/a1/dismiss', 'POST');
  });

  it('opens the Jarvis Mode screen when the banner is tapped', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'working', updatedAt: null },
      'GET /jarvis/alerts/pending': { alerts: [DUE_ALERT], deliveredNow: 1, scheduled: 0 },
    });

    await render(<JarvisAlertBanner />);
    await waitFor(() => expect(screen.getByLabelText('Open Jarvis alerts')).toBeOnTheScreen());

    await fireEvent.press(screen.getByLabelText('Open Jarvis alerts'));
    expect(mockPush).toHaveBeenCalledWith('/jarvis-mode');
  });

  it('fetches pending alerts again when the app returns to the foreground (resume fetch)', async () => {
    let pendingCalls = 0;
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/alerts/pending': () => {
        pendingCalls += 1;
        return pendingCalls === 1
          ? { alerts: [], deliveredNow: 0, scheduled: 0 }
          : { alerts: [DUE_ALERT], deliveredNow: 1, scheduled: 0 };
      },
    });
    const listeners: Array<(state: string) => void> = [];
    (AppState.addEventListener as unknown as jest.Mock).mockImplementationOnce(((
      _event: string,
      handler: (state: string) => void,
    ) => {
      listeners.push(handler);
      return { remove: jest.fn() };
    }) as never);

    await render(<JarvisAlertBanner />);
    await waitFor(() => expect(pendingCalls).toBe(1));
    expect(screen.queryByLabelText('Open Jarvis alerts')).toBeNull();

    await act(async () => {
      listeners.forEach((listener) => listener('active'));
    });
    await waitFor(() => expect(screen.getByText('Sponsor reply due')).toBeOnTheScreen());
    expect(pendingCalls).toBeGreaterThanOrEqual(2);
  });

  it('stays silent and never consumes the queue while Jarvis is off or quiet', async () => {
    for (const mode of ['off', 'quiet']) {
      mockedRequest.mockClear();
      respondWith({
        'GET /jarvis/state': { mode, updatedAt: null },
        'GET /jarvis/alerts/pending': { alerts: [DUE_ALERT], deliveredNow: 0, scheduled: 0 },
      });

      await render(<JarvisAlertBanner />);
      // Give the mount check a chance to run, then prove nothing rendered or was consumed.
      await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/state', 'GET'));
      expect(screen.queryByLabelText('Open Jarvis alerts')).toBeNull();
      expect(screen.queryByText('Sponsor reply due')).toBeNull();
      expect(callsTo('/jarvis/alerts/pending', 'GET')).toBe(0);
    }
  });

  it('speaks the first delivered alert with the shared delivery gate and skips when recording/busy', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/alerts/pending': { alerts: [DUE_ALERT], deliveredNow: 1, scheduled: 0 },
    });
    const first = await render(<JarvisAlertBanner />);
    await waitFor(() => expect(mockSpeak).toHaveBeenCalledTimes(1));
    expect(mockSpeak.mock.calls[0][0]).toContain('Sponsor reply due');
    expect(mockSpeak.mock.calls[0][1]).toBe('bn-BD');
    await first.unmount();

    // Same alert id on a fresh mount is deduped by the shared module state.
    const second = await render(<JarvisAlertBanner />);
    await waitFor(() => expect(screen.getByText('Sponsor reply due')).toBeOnTheScreen());
    expect(mockSpeak).toHaveBeenCalledTimes(1);
    await second.unmount();

    mockAssistantSettings = { ...mockAssistantSettings, jarvisRecordingMode: true };
    mockedRequest.mockClear();
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/alerts/pending': {
        alerts: [{ ...DUE_ALERT, id: 'a2' }],
        deliveredNow: 1,
        scheduled: 0,
      },
    });
    const third = await render(<JarvisAlertBanner />);
    await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/alerts/pending', 'GET'));
    expect(screen.getByText('Sponsor reply due')).toBeOnTheScreen();
    expect(mockSpeak).toHaveBeenCalledTimes(1);
    await third.unmount();
  });

  it('renders nothing when the queue is empty or the Worker is unreachable', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/alerts/pending': { alerts: [], deliveredNow: 0, scheduled: 2 },
    });
    await render(<JarvisAlertBanner />);
    await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/alerts/pending', 'GET'));
    expect(screen.queryByLabelText('Open Jarvis alerts')).toBeNull();

    respondWith({ 'GET /jarvis/state': new Error('network down') });
    await render(<JarvisAlertBanner />);
    await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/state', 'GET'));
    expect(screen.queryByLabelText('Open Jarvis alerts')).toBeNull();
  });
});
