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
const withInputs = {
  ...synthesized, id: 'c4', name: 'Docs skill',
  spec: {
    inputs: [
      { name: 'url', type: 'string', required: true },
      { name: 'task', type: 'string', required: true },
    ],
    steps: [{ tool: 'read_public_docs', args: { urlTemplate: '{{url}}' } }],
  },
};
const connected = {
  ...synthesized, id: 'c3', name: 'GitHub MCP', sourceType: 'connected', label: 'Connected (আসল MCP)',
  spec: { endpoint: 'https://mcp.example.com/rpc', tools: [{ name: 'search' }, { name: 'create_issue' }] },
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
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c1', {}, false));

    await fireEvent.press(screen.getByLabelText('Run Hook poster'));
    expect(screen.getByText('Owner & user নিশ্চয়ায়ন প্রয়োজন')).toBeOnTheScreen();
    expect(capabilityClient.run).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c2', {}, true));
  });

  it('creates a capability from a Bangla intent and deletes one', async () => {
    await render(<CapabilitiesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Capability intent'), 'Acme MCP কানেক্ট করে কাজ করো');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith('Acme MCP কানেক্ট করে কাজ করো', {}));

    await fireEvent.press(screen.getByLabelText('Delete Hook poster'));
    await waitFor(() => expect(capabilityClient.remove).toHaveBeenCalledWith('c2'));
  });

  it('forwards the optional MCP endpoint and OpenAPI URL when creating a capability', async () => {
    await render(<CapabilitiesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Capability intent'), 'GitHub MCP কানেক্ট করে issues দেখো');
    await fireEvent.changeText(screen.getByLabelText('MCP server endpoint'), 'https://mcp.example.com/rpc');
    await fireEvent.changeText(screen.getByLabelText('OpenAPI document URL'), 'https://api.example.com/openapi.json');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith('GitHub MCP কানেক্ট করে issues দেখো', {
      mcpEndpoint: 'https://mcp.example.com/rpc',
      openApiUrl: 'https://api.example.com/openapi.json',
    }));
  });

  it('collects declared inputs in the run modal before running a synthesized skill', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([withInputs] as never);
    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run Docs skill'));
    expect(capabilityClient.run).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText('Input url'), 'https://example.com/docs');
    await fireEvent.changeText(screen.getByLabelText('Input task'), 'summarize');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c4', { url: 'https://example.com/docs', task: 'summarize' }, false));
  });

  it('requires Owner approval for connected MCP tools and passes the chosen mcpTool with JSON arguments', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([connected] as never);
    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run GitHub MCP'));
    await fireEvent.press(screen.getByLabelText('টুল create_issue'));
    await fireEvent.changeText(screen.getByLabelText('MCP arguments (JSON)'), '{"title":"Bug"}');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    expect(capabilityClient.run).not.toHaveBeenCalled();
    expect(screen.getByText('Owner & user নিশ্চয়ায়ন প্রয়োজন')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c3', {}, true, { mcpTool: 'create_issue', mcpArguments: { title: 'Bug' } }));
  });

  it('blocks invalid MCP argument JSON before any network call', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([connected] as never);
    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run GitHub MCP'));
    await fireEvent.changeText(screen.getByLabelText('MCP arguments (JSON)'), '{oops');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    expect(screen.getByText(/Arguments বৈধ JSON/)).toBeOnTheScreen();
    expect(capabilityClient.run).not.toHaveBeenCalled();
    expect(screen.queryByText('Owner & user নিশ্চয়ায়ন প্রয়োজন')).toBeNull();
  });
});
