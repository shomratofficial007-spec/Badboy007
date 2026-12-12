import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { SettingsProfileCard } from '@/components/settings/SettingsProfileCard';

jest.setTimeout(20000);

jest.mock('expo-constants', () => ({
  expoConfig: { version: '2.5.0' },
  nativeAppVersion: '2.0.0',
}));

const colors = {
  background: '#000',
  card: '#111',
  border: '#333',
  foreground: '#fff',
  mutedForeground: '#aaa',
  primary: '#00d9ff',
  primaryForeground: '#000',
  secondary: '#222',
  input: '#333',
};

function constantsMock() {
  return require('expo-constants') as {
    expoConfig?: { version?: string };
    nativeAppVersion?: string;
  };
}

describe('SettingsProfileCard', () => {
  it('renders the online profile with the Expo config version', async () => {
    const onOpenAccount = jest.fn();
    await render(
      <SettingsProfileCard colors={colors} onlineAI onOpenAccount={onOpenAccount} />,
    );

    expect(screen.getByText('Badboy AI')).toBeOnTheScreen();
    expect(screen.getByText('v2.5.0')).toBeOnTheScreen();
    expect(screen.getByText('Online')).toBeOnTheScreen();
    expect(screen.getByText('Smart • Secure • Powerful')).toBeOnTheScreen();

    fireEvent.press(screen.getByLabelText('Open account settings'));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
  });

  it('renders the offline profile and falls back to the native app version', async () => {
    const constants = constantsMock();
    const previousExpoConfig = constants.expoConfig;
    constants.expoConfig = undefined;
    try {
      await render(
        <SettingsProfileCard colors={colors} onlineAI={false} onOpenAccount={jest.fn()} />,
      );
      expect(screen.getByText('v2.0.0')).toBeOnTheScreen();
      expect(screen.getByText('Offline')).toBeOnTheScreen();
    } finally {
      constants.expoConfig = previousExpoConfig;
    }
  });

  it('uses 1.0.0 when no version is available and recovers from a load failure', async () => {
    const constants = constantsMock();
    const previousExpoConfig = constants.expoConfig;
    const previousNativeAppVersion = constants.nativeAppVersion;
    constants.expoConfig = undefined;
    constants.nativeAppVersion = undefined;
    try {
      await render(
        <SettingsProfileCard colors={colors} onlineAI onOpenAccount={jest.fn()} />,
      );
      expect(screen.getByText('v1.0.0')).toBeOnTheScreen();
    } finally {
      constants.expoConfig = previousExpoConfig;
      constants.nativeAppVersion = previousNativeAppVersion;
    }

    Object.defineProperty(constants, 'expoConfig', {
      configurable: true,
      get() {
        throw new Error('expo-constants unavailable');
      },
    });
    try {
      await render(
        <SettingsProfileCard colors={colors} onlineAI={false} onOpenAccount={jest.fn()} />,
      );
      expect(screen.getByText('v1.0.0')).toBeOnTheScreen();
    } finally {
      Object.defineProperty(constants, 'expoConfig', {
        configurable: true,
        value: previousExpoConfig,
        writable: true,
      });
    }
  });
});
