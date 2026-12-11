import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatDrawer } from '@/components/chat/ChatDrawer';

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

const insets = { top: 0, bottom: 0, left: 0, right: 0 };

const baseProps = {
  open: true,
  colors,
  insets,
  onClose: jest.fn(),
  onNewChat: jest.fn(),
  onSearch: jest.fn(),
  onHistory: jest.fn(),
  onOptions: jest.fn(),
  onSettings: jest.fn(),
  onAiStyle: jest.fn(),
  onCreative: jest.fn(),
  onDeveloperMode: jest.fn(),
  onHelp: jest.fn(),
};

describe('ChatDrawer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders nothing while closed', async () => {
    await render(<ChatDrawer {...baseProps} open={false} />);

    expect(screen.queryByText('নতুন চ্যাট')).not.toBeOnTheScreen();
  });

  it('renders every navigation item', async () => {
    await render(<ChatDrawer {...baseProps} />);

    for (const label of [
      'নতুন চ্যাট',
      'চ্যাট খুঁজুন',
      'চ্যাট হিস্টোরি',
      'চ্যাট অপশন',
      'সেটিংস',
      'AI ব্যক্তিত্ব',
      'সৃজনশীল লেখা',
      'Developer Mode',
      'সাহায্য ও অ্যাপের তথ্য',
    ]) {
      expect(screen.getByText(label)).toBeOnTheScreen();
    }
  });

  it('wires the navigation and close actions', async () => {
    await render(<ChatDrawer {...baseProps} />);

    await fireEvent.press(screen.getByText('নতুন চ্যাট'));
    await fireEvent.press(screen.getByText('চ্যাট খুঁজুন'));
    await fireEvent.press(screen.getByText('চ্যাট হিস্টোরি'));
    await fireEvent.press(screen.getByText('চ্যাট অপশন'));
    await fireEvent.press(screen.getByText('সেটিংস'));
    await fireEvent.press(screen.getByText('AI ব্যক্তিত্ব'));
    await fireEvent.press(screen.getByText('সৃজনশীল লেখা'));
    await fireEvent.press(screen.getByLabelText('Developer Mode খুলুন'));
    await fireEvent.press(screen.getByText('সাহায্য ও অ্যাপের তথ্য'));

    expect(baseProps.onNewChat).toHaveBeenCalledTimes(1);
    expect(baseProps.onSearch).toHaveBeenCalledTimes(1);
    expect(baseProps.onHistory).toHaveBeenCalledTimes(1);
    expect(baseProps.onOptions).toHaveBeenCalledTimes(1);
    expect(baseProps.onSettings).toHaveBeenCalledTimes(1);
    expect(baseProps.onAiStyle).toHaveBeenCalledTimes(1);
    expect(baseProps.onCreative).toHaveBeenCalledTimes(1);
    expect(baseProps.onDeveloperMode).toHaveBeenCalledTimes(1);
    expect(baseProps.onHelp).toHaveBeenCalledTimes(1);
  });

  it('closes from the scrim and the close button', async () => {
    await render(<ChatDrawer {...baseProps} />);

    await fireEvent.press(screen.getByLabelText('মেনু বন্ধ করুন'));
    await fireEvent.press(screen.getByLabelText('বন্ধ করুন'));

    expect(baseProps.onClose).toHaveBeenCalledTimes(2);
  });
});
