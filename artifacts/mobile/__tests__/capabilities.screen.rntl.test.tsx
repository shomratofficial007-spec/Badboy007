import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import CapabilitiesScreen from '@/app/(tabs)/capabilities';
import { capabilityClient } from '@/lib/assistant/capabilities';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

jest.mock('@/hooks/useColors', () => ({
  useColors: () => ({
    background: '#000', foreground: '#fff', mutedForeground: '#aaa',
    primary: '#00d9ff', primaryForeground: '#000', secondary: '#222',
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/lib/assistant/capabilities', () => {
  const actual = jest.requireActual('@/lib/assistant/capabilities');
  return {
    ...actual,
    capabilityClient: {
      list: jest.fn(),
      resolveIntent: jest.fn(),
      run: jest.fn(),
      remove: jest.fn(),
    },
  };
});

const synthesized = {
  id: 'c1', name: 'Acme সমতুল্য skill', sourceType: 'synthesized', label: 'Synthesized (Badboy-র বানানো সমতুল্য)',
  status: 'active', createdAt: '2026-12-20T00:00:00.000Z', lastUsedAt: null,
  spec: { steps: [{ tool: 'read_public_docs', args: { urlTemplate: '{{url}}' } }] },
};
const poster = {
  ...synthesized, id: 'c2', name: 'Hook poster', sourceType: 'adapter', label: 'Adapter',
  spec: { steps: [{ tool: 'guarded_http_fetch', args: { urlTemplate: '{{url}}', method: 'POST' } }] },
};

describe('CapabilitiesScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(capabilityClient.list).mockResolvedValue([synthesized, poster] as never);
    jest.mocked(capabilityClient.run).mockResolvedValue({ ok: true } as never);
    jest.mocked(capabilityClient.remove).mockResolvedValue(undefined as never);
    jest.mocked(capabilityClient.resolveIntent).mockResolvedValue({
      sourceType: 'synthesized', label: 'Synthesized (Badboy-র বানানো সমতুল্য)', capability: synthesized,
    } as never);
  });

  it('lists capabilities with honest source labels', async () => {
    await render(<CapabilitiesScreen />);
    expect(screen.getByText('Capabilities')).toBeOnTheScreen();
    expect(screen.getByText('Synthesized (Badboy-র বানানো সমতুল্য)')).toBeOnTheScreen();
    expect(screen.getByText('Adapter')).toBeOnTheScreen();
  });

  it('runs a read-only capability without approval, and asks Owner confirmation before a side-effecting one', async () => {
    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run Acme সমতুল্য skill'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c1', expect.anything(), false));

    await fireEvent.press(screen.getByLabelText('Run Hook poster'));
    expect(screen.getByText('Owner নিশ্চয়ায়ন প্রয়োজন')).toBeOnTheScreen();
    expect(capabilityClient.run).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c2', expect.anything(), true));
  });

  it('creates a capability from a Bangla intent and deletes one', async () => {
    await render(<CapabilitiesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Capability intent'), 'Acme MCP কানেক্ট করে কাজ করো');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith('Acme MCP কানেক্ট করে কাজ করো'));

    await fireEvent.press(screen.getByLabelText('Delete Hook poster'));
    await waitFor(() => expect(capabilityClient.remove).toHaveBeenCalledWith('c2'));
  });
});
