import { render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AssistantProvider, useAssistant } from '@/context/AssistantContext';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

jest.mock('expo', () => ({
  reloadAppAsync: jest.fn(async () => undefined),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/lib/assistant/storage', () => ({
  readLocalState: async () => ({
    messages: [],
    memories: [],
    settings: {},
    storageError: null,
  }),
  persistMessages: async () => undefined,
  persistSettings: async () => undefined,
  removeMemoryNote: async () => undefined,
  storeMemoryNote: async () => undefined,
  updateMemoryNote: async () => undefined,
  trimChatHistory: (messages: unknown[]) => messages,
}));

function ReadyContent() {
  const { ready } = useAssistant();
  return <Text>{ready ? 'app ready' : 'loading'}</Text>;
}

function StartupCrash(): React.ReactElement {
  throw new Error('startup child exploded');
}

describe('app startup error handling', () => {
  it('boots AssistantProvider when React Native aliases window to its global', async () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: globalThis,
    });

    try {
      await render(
        <ErrorBoundary>
          <AssistantProvider>
            <ReadyContent />
          </AssistantProvider>
        </ErrorBoundary>,
      );

      await waitFor(() => expect(screen.getByText('app ready')).toBeOnTheScreen());
      expect(screen.queryByText('Something went wrong')).not.toBeOnTheScreen();
    } finally {
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });

  it('shows the default fallback when a startup child throws inside AssistantProvider', async () => {
    const onError = jest.fn();
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await render(
        <ErrorBoundary onError={onError}>
          <AssistantProvider>
            <StartupCrash />
          </AssistantProvider>
        </ErrorBoundary>,
      );
    } finally {
      consoleSpy.mockRestore();
    }

    expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
    expect(screen.getByText('Try Again')).toBeOnTheScreen();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'startup child exploded' }),
      expect.any(String),
    );
  });
});
