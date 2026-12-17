import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Pressable, Text } from 'react-native';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import type { ErrorFallbackProps } from '@/components/ErrorFallback';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function Boom(): React.ReactElement {
  throw new Error('render exploded');
}

function Safe(): React.ReactElement {
  return <Text>Recovered content</Text>;
}

describe('ErrorBoundary', () => {
  it('renders children while nothing throws', async () => {
    await render(
      <ErrorBoundary>
        <Text>Healthy content</Text>
      </ErrorBoundary>,
    );

    expect(screen.getByText('Healthy content')).toBeOnTheScreen();
  });

  it('shows the default fallback outside AssistantProvider and reports the error', async () => {
    const onError = jest.fn();
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await render(
        <ErrorBoundary onError={onError}>
          <Boom />
        </ErrorBoundary>,
      );
    } finally {
      consoleSpy.mockRestore();
    }

    expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
    expect(screen.getByText('Try Again')).toBeOnTheScreen();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'render exploded' }),
      expect.any(String),
    );
  });

  it('resets through a custom fallback and renders children again', async () => {
    let shouldThrow = true;

    function MaybeThrow(): React.ReactElement {
      if (shouldThrow) throw new Error('temporary failure');
      return <Text>Recovered content</Text>;
    }

    function Fallback({ error, resetError }: ErrorFallbackProps) {
      return (
        <Pressable onPress={resetError} accessibilityRole="button">
          <Text>{error.message}</Text>
        </Pressable>
      );
    }

    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await render(
        <ErrorBoundary FallbackComponent={Fallback}>
          <MaybeThrow />
        </ErrorBoundary>,
      );
    } finally {
      consoleSpy.mockRestore();
    }

    expect(screen.getByText('temporary failure')).toBeOnTheScreen();

    shouldThrow = false;
    await fireEvent.press(screen.getByText('temporary failure'));

    expect(screen.getByText('Recovered content')).toBeOnTheScreen();
  });
});
