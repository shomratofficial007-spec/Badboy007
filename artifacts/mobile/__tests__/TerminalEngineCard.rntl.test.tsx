import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { TerminalEngineCard } from '@/components/chat/TerminalEngineCard';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  primary: '#00d9ff', primaryForeground: '#000', background: '#000', card: '#111',
  border: '#333', foreground: '#fff', mutedForeground: '#aaa', secondary: '#222', destructive: '#f00',
};

const supported = {
  supported: true, statusLabel: 'রেডি' as const, reasons: [], osLabel: 'Android 15', ramLabel: '8 GB',
};
const unsupported = {
  supported: false, statusLabel: 'আনসাপোর্টেড' as const, reasons: ['কমপক্ষে 2 GB RAM দরকার।'],
  osLabel: 'Android 9', ramLabel: '1 GB',
};

const baseProps = {
  colors,
  logs: [],
  logsOpen: false,
  onEnable: jest.fn(),
  onDisable: jest.fn(),
  onToggleLogs: jest.fn(),
};

describe('TerminalEngineCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows ready status with OS/RAM and the enable button when supported and idle', async () => {
    await render(<TerminalEngineCard {...baseProps} capability={supported} engineState="idle" />);
    expect(screen.getByText('ইঞ্জিন স্ট্যাটাস: রেডি')).toBeOnTheScreen();
    expect(screen.getByText('OS: Android 15 · RAM: 8 GB')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Enable Native Terminal Engine'));
    expect(baseProps.onEnable).toHaveBeenCalledTimes(1);
  });

  it('shows the installing state while starting', async () => {
    await render(<TerminalEngineCard {...baseProps} capability={supported} engineState="starting" />);
    expect(screen.getByText('ইনস্টল হচ্ছে...')).toBeOnTheScreen();
  });

  it('shows ready text, the log icon and Disable while running', async () => {
    await render(<TerminalEngineCard {...baseProps} capability={supported} engineState="running" logsOpen logs={[{ id: 1, text: 'hello log', timestamp: '2026-01-01T00:00:00.000Z' }]} />);
    expect(screen.getByText('রেডি')).toBeOnTheScreen();
    expect(screen.getByText('hello log')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('টার্মিনাল লগ দেখুন'));
    expect(baseProps.onToggleLogs).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Disable terminal engine'));
    expect(baseProps.onDisable).toHaveBeenCalledTimes(1);
  });

  it('shows unsupported reasons and no enable button when unsupported', async () => {
    await render(<TerminalEngineCard {...baseProps} capability={unsupported} engineState="idle" />);
    expect(screen.getByText('ইঞ্জিন স্ট্যাটাস: আনসাপোর্টেড')).toBeOnTheScreen();
    expect(screen.getByText('কমপক্ষে 2 GB RAM দরকার।')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Enable Native Terminal Engine')).not.toBeOnTheScreen();
  });
});
