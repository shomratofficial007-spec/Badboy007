import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import PluginsScreen from '@/app/(tabs)/plugins';
import {
  loadEnabledPluginIds,
  setAgentPluginEnabled,
} from '@/lib/assistant/pluginStorage';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

jest.mock('@/hooks/useColors', () => ({
  useColors: () => ({
    background: '#000',
    foreground: '#fff',
    mutedForeground: '#aaa',
    primary: '#00d9ff',
    primaryForeground: '#000',
    card: '#111',
    border: '#333',
    input: '#444',
    destructive: '#f44',
    secondary: '#222',
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/lib/assistant/pluginStorage', () => ({
  loadEnabledPluginIds: jest.fn(),
  setAgentPluginEnabled: jest.fn(),
}));

describe('PluginsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(loadEnabledPluginIds).mockResolvedValue([]);
    jest.mocked(setAgentPluginEnabled).mockResolvedValue(['web-research']);
  });

  it('lists every built-in plugin as disabled by default', async () => {
    await render(<PluginsScreen />);

    expect(screen.getByText('Plugin Manager')).toBeOnTheScreen();
    for (const name of [
      'Web Research',
      'Home Assistant',
      'Slack History',
      'Discord History',
      'Google Calendar',
      'Capabilities (read-only)',
    ]) {
      expect(screen.getByText(name)).toBeOnTheScreen();
    }
    expect(screen.getAllByText('Disabled')).toHaveLength(6);
    expect(screen.getByLabelText('Enable Web Research')).toBeOnTheScreen();
    expect(screen.getByLabelText('Enable Capabilities (read-only)')).toBeOnTheScreen();
  });

  it('enables a plugin and shows the persisted state', async () => {
    await render(<PluginsScreen />);

    await fireEvent(screen.getByLabelText('Enable Web Research'), 'valueChange', true);

    await waitFor(() =>
      expect(setAgentPluginEnabled).toHaveBeenCalledWith('web-research', true),
    );
    await waitFor(() => expect(screen.getByText('Enabled for Agent')).toBeOnTheScreen());
  });

  it('shows a storage error without pretending the plugin changed', async () => {
    jest.mocked(loadEnabledPluginIds).mockRejectedValueOnce(new Error('storage offline'));

    await render(<PluginsScreen />);

    await waitFor(() =>
      expect(screen.getByText('storage offline')).toBeOnTheScreen(),
    );
    expect(screen.getAllByText('Disabled')).toHaveLength(6);
  });
});
