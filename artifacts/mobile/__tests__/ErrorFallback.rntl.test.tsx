import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { reloadAppAsync } from 'expo';

import { ErrorFallback } from '@/components/ErrorFallback';
import colors from '@/constants/colors';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

jest.mock('expo', () => ({
  reloadAppAsync: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 10, bottom: 10, left: 0, right: 0 }),
}));

describe('ErrorFallback', () => {
  beforeEach(() => {
    jest.mocked(reloadAppAsync).mockResolvedValue(undefined);
  });

  it('renders with the static fallback palette outside AssistantProvider', async () => {
    const view = await render(
      <ErrorFallback error={new Error('outside provider')} resetError={jest.fn()} />,
    );

    expect(view.getByText('Something went wrong')).toBeOnTheScreen();
    expect(view.getByText('Something went wrong')).toHaveStyle({
      color: colors.themes.badboy.foreground,
    });
  });

  it('opens and closes the developer error details modal', async () => {
    const error = new Error('boom');
    error.stack = 'Error: boom\n    at test';
    const view = await render(<ErrorFallback error={error} resetError={jest.fn()} />);

    expect(view.getByText('Something went wrong')).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText('View error details'));
    expect(view.getByText('Error Details')).toBeOnTheScreen();
    expect(view.getByText(/Stack Trace:/)).toBeOnTheScreen();

    await fireEvent.press(view.getByLabelText('Close error details'));
    expect(view.queryByText('Error Details')).not.toBeOnTheScreen();
  });

  it('renders an error without a stack and resets when restart fails', async () => {
    const resetError = jest.fn();
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(reloadAppAsync).mockRejectedValue(new Error('cannot reload'));

    try {
      const view = await render(
        <ErrorFallback error={{ message: 'no stack', stack: undefined } as Error} resetError={resetError} />,
      );

      await fireEvent.press(view.getByLabelText('View error details'));
      expect(view.getByText(/Error: no stack/)).toBeOnTheScreen();
      expect(view.queryByText(/Stack Trace:/)).not.toBeOnTheScreen();

      await fireEvent.press(view.getByText('Try Again'));
      await waitFor(() => expect(resetError).toHaveBeenCalledTimes(1));
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('restarts without resetting when reload succeeds', async () => {
    const resetError = jest.fn();
    const view = await render(<ErrorFallback error={new Error('boom')} resetError={resetError} />);

    await fireEvent.press(view.getByText('Try Again'));
    await waitFor(() => expect(reloadAppAsync).toHaveBeenCalledTimes(1));
    expect(resetError).not.toHaveBeenCalled();
  });
});
