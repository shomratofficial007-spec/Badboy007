import { render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { useLastNotificationResponse } from 'expo-notifications';

import JarvisNotificationTapHandler from '@/components/JarvisNotificationTapHandler';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/context/OwnerAuthContext', () => ({
  useOwnerAuth: () => ({ ready: true, authenticated: true }),
}));
jest.mock('expo-notifications', () => ({
  useLastNotificationResponse: jest.fn(),
}));

const mockedLast = useLastNotificationResponse as unknown as jest.Mock;

describe('JarvisNotificationTapHandler', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockedLast.mockReset();
  });

  it('opens jarvis-mode with the tapped alert id', async () => {
    mockedLast.mockReturnValue({
      notification: { request: { content: { data: { alertId: 'alert-7', kind: 'deadline_soon' } } } },
    });
    await render(<JarvisNotificationTapHandler />);
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/jarvis-mode', params: { alertId: 'alert-7' } }),
    );
  });

  it('opens jarvis-mode when the notification carries no alert id', async () => {
    mockedLast.mockReturnValue({
      notification: { request: { content: { data: {} } } },
    });
    await render(<JarvisNotificationTapHandler />);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/jarvis-mode'));
  });
});
