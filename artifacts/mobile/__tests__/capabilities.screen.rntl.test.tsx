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
      listInternalSkills: jest.fn(),
      toggleInternalSkill: jest.fn(),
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
const internalSkill = {
  id: 'content_classification',
  name: 'Content Classification',
  nameBn: 'কনটেন্ট শ্রেণীবিভাগ',
  description: 'Deterministic classifier',
  risk: 'read_only',
  requiresApproval: false,
  configured: true,
  enabled: true,
  tools: [
    {
      name: 'classify',
      label: 'Classify text',
      description: 'Classifies text',
      sideEffecting: false,
      requiresApproval: false,
      inputs: [{ name: 'text', type: 'string', required: true }],
    },
  ],
};
const writeSkill = {
  ...internalSkill,
  id: 'file_management',
  name: 'File Management',
  nameBn: 'ফাইল পরিচালনা',
  risk: 'high_privilege',
  requiresApproval: true,
  configured: true,
};
const internalCapability = {
  ...synthesized,
  id: 'c6',
  name: 'Content Classification (Internal)',
  sourceType: 'internal',
  label: 'Internal (Badboy-র নিজস্ব)',
  spec: {
    skillId: 'content_classification',
    requiresApproval: false,
    operations: [
      {
        id: 'classify',
        label: 'Classify text',
        method: 'INTERNAL',
        target: 'internal:content_classification/classify',
        requiresApproval: false,
        sideEffecting: false,
        inputs: [{ name: 'text', type: 'string', required: true }],
      },
    ],
  },
};
const internalWriteCapability = {
  ...synthesized,
  id: 'c7',
  name: 'File Management (Internal)',
  sourceType: 'internal',
  label: 'Internal (Badboy-র নিজস্ব)',
  spec: {
    skillId: 'file_management',
    requiresApproval: true,
    operations: [
      {
        id: 'write',
        label: 'Write workspace file',
        method: 'INTERNAL',
        target: 'internal:file_management/write',
        requiresApproval: true,
        sideEffecting: true,
        inputs: [
          { name: 'path', type: 'string', required: true },
          { name: 'content', type: 'string', required: true },
        ],
      },
    ],
  },
};
const itemsAdapter = {
  ...synthesized, id: 'c5', name: 'Items API adapter', sourceType: 'adapter', label: 'Adapter',
  spec: {
    inputs: [], steps: [],
    operations: [
      {
        id: 'get_items', label: 'GET /items', method: 'GET', target: 'https://api.example.com/items',
        inputs: [{ name: 'limit', type: 'number', required: false }],
        steps: [{ tool: 'guarded_http_fetch', args: { urlTemplate: 'https://api.example.com/items?limit={{limit}}', method: 'GET' } }],
      },
      {
        id: 'delete_item', label: 'DELETE /items/{id}', method: 'DELETE', target: 'https://api.example.com/items/{{id}}',
        inputs: [{ name: 'id', type: 'string', required: true }],
        steps: [{ tool: 'guarded_http_fetch', args: { urlTemplate: 'https://api.example.com/items/{{id}}', method: 'DELETE' } }],
      },
    ],
  },
};

describe('CapabilitiesScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(capabilityClient.list).mockResolvedValue([synthesized, poster] as never);
    jest.mocked(capabilityClient.run).mockResolvedValue({ ok: true } as never);
    jest.mocked(capabilityClient.remove).mockResolvedValue(undefined as never);
    jest.mocked(capabilityClient.listInternalSkills).mockResolvedValue([internalSkill] as never);
    jest.mocked(capabilityClient.toggleInternalSkill).mockResolvedValue({
      ...internalSkill, enabled: false,
    } as never);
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

  it('discovers internal skills with risk/approval/configuration status and toggles them', async () => {
    await render(<CapabilitiesScreen />);
    expect(screen.getByText('Internal skills (1)')).toBeOnTheScreen();
    expect(screen.getByText(/content_classification · read_only · চালু/)).toBeOnTheScreen();
    expect(screen.getByText(/Content Classification · কনটেন্ট শ্রেণীবিভাগ/)).toBeOnTheScreen();
    expect(screen.getByText(/Read-only — Owner & user নিশ্চয়ায়ন ছাড়াই চলবে/)).toBeOnTheScreen();
    expect(screen.getByText('Configured')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Toggle internal skill content_classification'));
    await waitFor(() => expect(capabilityClient.toggleInternalSkill).toHaveBeenCalledWith('content_classification', false));
    await waitFor(() => expect(screen.getByText(/content_classification · read_only · বন্ধ/)).toBeOnTheScreen());
  });

  it('runs an internal read-only operation without approval and a side-effecting one only after approval', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([internalCapability, internalWriteCapability] as never);
    await render(<CapabilitiesScreen />);

    await fireEvent.press(screen.getByLabelText('Run Content Classification (Internal)'));
    expect(screen.getByText('Internal অপারেশন নির্বাচন করুন (শুধু নির্বাচিতটি চলবে):')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Input text'), 'Great app');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith(
      'c6', { text: 'Great app' }, false, { operation: 'classify' },
    ));

    jest.mocked(capabilityClient.run).mockClear();
    await fireEvent.press(screen.getByLabelText('Run File Management (Internal)'));
    await fireEvent.changeText(screen.getByLabelText('Input path'), 'notes/a.md');
    await fireEvent.changeText(screen.getByLabelText('Input content'), 'hello');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    expect(capabilityClient.run).not.toHaveBeenCalled();
    expect(screen.getByText('Owner & user নিশ্চয়ায়ন প্রয়োজন')).toBeOnTheScreen();
    expect(screen.getByText(/INTERNAL internal:file_management\/write/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith(
      'c7', { path: 'notes/a.md', content: 'hello' }, true, { operation: 'write' },
    ));
  });

  it('shows unconfigured internal skills honestly', async () => {
    jest.mocked(capabilityClient.listInternalSkills).mockResolvedValue([{
      ...writeSkill,
      id: 'image_video_generation',
      name: 'Image & Video Generation',
      nameBn: 'ছবি ও ভিডিও তৈরি',
      requiresApproval: true,
      risk: 'side_effect',
      configured: false,
      unconfiguredReason: 'Image/video generation is not configured on this Worker.',
      tools: [],
    }] as never);
    await render(<CapabilitiesScreen />);
    expect(screen.getByText(/Not configured — Image\/video generation is not configured/)).toBeOnTheScreen();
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

  it('sends the optional provider Bearer token only for the request and clears it after connecting', async () => {
    await render(<CapabilitiesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Capability intent'), 'GitHub MCP কানেক্ট করে issues দেখো');
    await fireEvent.changeText(screen.getByLabelText('MCP server endpoint'), 'https://mcp.example.com/rpc');
    await fireEvent.changeText(screen.getByLabelText('MCP Bearer token'), 'ghp_provider_secret');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith(
      'GitHub MCP কানেক্ট করে issues দেখো',
      { mcpEndpoint: 'https://mcp.example.com/rpc', authToken: 'ghp_provider_secret' },
    ));
    expect(screen.getByLabelText('MCP Bearer token').props.value).toBe('');
  });

  it('passes the provider Bearer token through approval for a connected run without displaying it', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([connected] as never);
    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run GitHub MCP'));
    expect(screen.getByLabelText('MCP run token').props.secureTextEntry).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('MCP run token'), 'mcp_run_secret');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    expect(screen.getByText('Owner & user নিশ্চয়ায়ন প্রয়োজন')).toBeOnTheScreen();
    expect(screen.queryByText(/mcp_run_secret/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith(
      'c3', {}, true, { mcpTool: 'search', mcpArguments: {}, authToken: 'mcp_run_secret' },
    ));
  });

  it('runs only the selected OpenAPI operation and shows method + target before approving a write', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([itemsAdapter] as never);
    await render(<CapabilitiesScreen />);

    await fireEvent.press(screen.getByLabelText('Run Items API adapter'));
    expect(screen.getByText('OpenAPI অপারেশন নির্বাচন করুন (শুধু নির্বাচিতটি চালবে):')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Input limit'), '5');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c5', { limit: 5 }, false, { operation: 'get_items' }));

    jest.mocked(capabilityClient.run).mockClear();
    await fireEvent.press(screen.getByLabelText('Run Items API adapter'));
    await fireEvent.press(screen.getByLabelText('অপারেশন DELETE /items/{id}'));
    await fireEvent.changeText(screen.getByLabelText('Input id'), '42');
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    expect(capabilityClient.run).not.toHaveBeenCalled();
    expect(screen.getByText(/DELETE https:\/\/api\.example\.com\/items\/\{\{id\}\}/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('নিশ্চয়ায়ন করে চালান'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith('c5', { id: '42' }, true, { operation: 'delete_item' }));
  });

  it('constrains the connected run modal to the visible viewport with a scrollable tool list', async () => {
    const spy = jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
      width: 320, height: 480, scale: 2, fontScale: 1,
    });
    try {
      jest.mocked(capabilityClient.list).mockResolvedValue([connected] as never);
      await render(<CapabilitiesScreen />);
      await fireEvent.press(screen.getByLabelText('Run GitHub MCP'));
      const list = screen.getByLabelText('MCP টুল তালিকা');
      expect(list).toBeOnTheScreen();
      expect(list).toHaveStyle({ flexShrink: 1 });
      expect(screen.getByText('চালান: GitHub MCP').parent).toHaveStyle({ maxHeight: 432 });
      expect(screen.getByLabelText('চালান নিশ্চিত করুন')).toBeOnTheScreen();
      expect(screen.getByLabelText('MCP run token')).toBeOnTheScreen();
    } finally {
      spy.mockRestore();
    }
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

  it('clears the provider Bearer token after a failed connect so it is never sent to a new endpoint', async () => {
    jest.mocked(capabilityClient.resolveIntent).mockRejectedValueOnce(new Error('connect failed'));
    await render(<CapabilitiesScreen />);
    await fireEvent.changeText(screen.getByLabelText('Capability intent'), 'GitHub MCP কানেক্ট করে issues দেখো');
    await fireEvent.changeText(screen.getByLabelText('MCP server endpoint'), 'https://mcp.old.example/rpc');
    await fireEvent.changeText(screen.getByLabelText('MCP Bearer token'), 'old_provider_secret');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith(
      'GitHub MCP কানেক্ট করে issues দেখো',
      { mcpEndpoint: 'https://mcp.old.example/rpc', authToken: 'old_provider_secret' },
    ));
    await waitFor(() => expect(screen.getByLabelText('MCP Bearer token').props.value).toBe(''));
    expect(screen.getByText('connect failed')).toBeOnTheScreen();

    jest.mocked(capabilityClient.resolveIntent).mockClear();
    await fireEvent.changeText(screen.getByLabelText('MCP server endpoint'), 'https://mcp.new.example/rpc');
    await fireEvent.press(screen.getByLabelText('Capability তৈরি করুন'));
    await waitFor(() => expect(capabilityClient.resolveIntent).toHaveBeenCalledWith(
      'GitHub MCP কানেক্ট করে issues দেখো',
      { mcpEndpoint: 'https://mcp.new.example/rpc' },
    ));
  });
});
