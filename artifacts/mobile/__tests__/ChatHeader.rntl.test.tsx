import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Animated } from 'react-native';

import { ChatHeader } from '@/components/chat/ChatHeader';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('@/components/BadboyLogo', () => ({ BadboyLogo: () => null }));

const colors = {
  primary: '#00d9ff',
  primaryForeground: '#000',
  background: '#000',
  card: '#111',
  border: '#333',
  foreground: '#fff',
  mutedForeground: '#aaa',
  secondary: '#222',
};

const baseProps = {
  colors,
  compactLayout: false,
  pulse: new Animated.Value(1),
  developerMode: false,
  onlineAI: true,
  localOmniRouteEnabled: false,
  aiProvider: 'server',
  localOmniRouteModel: '',
  aiModel: '',
  languageLabel: 'বাংলা',
  statusText: 'প্রস্তুত',
  statusColor: '#00e676',
  onOpenDrawer: jest.fn(),
  onOpenSettings: jest.fn(),
  onOpenProviderSettings: jest.fn(),
  onOpenModelSettings: jest.fn(),
  onOpenTools: jest.fn(),
  onOpenOptions: jest.fn(),
  onToggleLanguage: jest.fn(),
  onNewChat: jest.fn(),
};

describe('ChatHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the brand, provider strip and language label', async () => {
    await render(<ChatHeader {...baseProps} />);

    expect(screen.getByText('Badboy AI')).toBeOnTheScreen();
    expect(screen.getByText('প্রস্তুত')).toBeOnTheScreen();
    // Badge clipping regression (device): long status text must ellipsize to
    // one line inside the shrinkable badge instead of overflowing the row.
    expect(screen.getByText('প্রস্তুত').props.numberOfLines).toBe(1);
    expect(screen.getByText('Server AI')).toBeOnTheScreen();
    expect(screen.getByText('Auto Free Model')).toBeOnTheScreen();
    expect(screen.getByText('Online')).toBeOnTheScreen();
    expect(screen.getByText('বাংলা')).toBeOnTheScreen();
    expect(screen.getByText('তোমার AI সহকারী')).toBeOnTheScreen();
  });

  it('shows the local OmniRoute provider and model when enabled', async () => {
    await render(
      <ChatHeader
        {...baseProps}
        localOmniRouteEnabled
        localOmniRouteModel="gemma-3n"
        aiModel="ignored"
      />,
    );

    expect(screen.getByText('Local OmniRoute')).toBeOnTheScreen();
    expect(screen.getByText('gemma-3n')).toBeOnTheScreen();
  });

  it('falls back to the offline subtitle and model placeholder', async () => {
    await render(
      <ChatHeader
        {...baseProps}
        onlineAI={false}
        localOmniRouteEnabled
        localOmniRouteModel=""
      />,
    );

    expect(screen.getByText('অফলাইন মোড')).toBeOnTheScreen();
    expect(screen.getByText('Model not set')).toBeOnTheScreen();
    expect(screen.getByText('Offline')).toBeOnTheScreen();
  });

  it('wires every header action', async () => {
    await render(<ChatHeader {...baseProps} />);

    await fireEvent.press(screen.getByLabelText('সাইড মেনু খুলুন'));
    await fireEvent.press(screen.getByLabelText('Settings'));
    await fireEvent.press(screen.getByLabelText('সব AI Tools খুলুন'));
    await fireEvent.press(screen.getByLabelText('চ্যাট অপশন খুলুন'));
    await fireEvent.press(screen.getByLabelText('ভাষা পরিবর্তন করুন'));
    await fireEvent.press(screen.getByLabelText('নতুন চ্যাট শুরু করুন'));
    await fireEvent.press(screen.getByLabelText('AI Provider: Server AI'));
    await fireEvent.press(screen.getByLabelText('Model: Auto Free Model'));

    expect(baseProps.onOpenDrawer).toHaveBeenCalledTimes(1);
    // Gear opens the settings list; provider/model cells deep-link to AI.
    expect(baseProps.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(baseProps.onOpenProviderSettings).toHaveBeenCalledTimes(1);
    expect(baseProps.onOpenModelSettings).toHaveBeenCalledTimes(1);
    expect(baseProps.onOpenTools).toHaveBeenCalledTimes(1);
    expect(baseProps.onOpenOptions).toHaveBeenCalledTimes(1);
    expect(baseProps.onToggleLanguage).toHaveBeenCalledTimes(1);
    expect(baseProps.onNewChat).toHaveBeenCalledTimes(1);
  });
});
