import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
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

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
  readAsStringAsync: jest.fn(async () => ''),
  writeAsStringAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(async () => []),
  makeDirectoryAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(async () => {}),
}));

jest.mock('react-native-webview', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    WebView: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'mini-app-webview', ...props }),
  };
});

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
      getInternalSkillJob: jest.fn(),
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

const browserCapability = {
  ...synthesized,
  id: 'c8',
  name: 'Browser Control (Internal)',
  sourceType: 'internal',
  spec: {
    skillId: 'browser_control',
    requiresApproval: false,
    operations: [
      {
        id: 'browser_read',
        label: 'Read page',
        method: 'INTERNAL',
        target: 'internal:browser_control/browser_read',
        requiresApproval: false,
        sideEffecting: false,
        inputs: [],
      },
    ],
  },
};
const miniAppCapability = {
  ...synthesized,
  id: 'c9',
  name: 'Mini Apps (Internal)',
  sourceType: 'internal',
  spec: {
    skillId: 'mini_app_development',
    requiresApproval: false,
    operations: [
      {
        id: 'mini_app_run',
        label: 'Run mini-app',
        method: 'INTERNAL',
        target: 'internal:mini_app_development/mini_app_run',
        requiresApproval: false,
        sideEffecting: false,
        inputs: [],
      },
    ],
  },
};
const queuedBrowserResponse = {
  label: 'Internal (Badboy-র নিজস্ব)',
  sourceType: 'internal',
  outputs: [
    {
      tool: 'browser_read',
      output: [
        '<<<UNTRUSTED_DATA source="internal:browser_control/browser_read">>>',
        '{"queued":true,"jobId":"job_abc","status":"queued","skillId":"browser_control","tool":"browser_read","note":"Device job queued."}',
        '<<<END_UNTRUSTED_DATA>>>',
      ].join('\n'),
    },
  ],
};
const queuedMiniAppResponse = {
  label: 'Internal (Badboy-র নিজস্ব)',
  sourceType: 'internal',
  outputs: [
    {
      tool: 'mini_app_run',
      output: [
        '<<<UNTRUSTED_DATA source="internal:mini_app_development/mini_app_run">>>',
        '{"queued":true,"jobId":"job_mini","status":"queued","skillId":"mini_app_development","tool":"mini_app_run"}',
        '<<<END_UNTRUSTED_DATA>>>',
      ].join('\n'),
    },
  ],
};
const completedJob = (overrides: Record<string, unknown>) => ({
  id: 'job_abc',
  skillId: 'browser_control',
  tool: 'browser_read',
  args: {},
  status: 'completed',
  result: null,
  error: null,
  createdAt: '2026-12-29T00:00:00.000Z',
  updatedAt: '2026-12-29T00:00:01.000Z',
  ...overrides,
});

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

  it('polls a queued device job and shows the final result from the job status endpoint', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([browserCapability] as never);
    jest.mocked(capabilityClient.run).mockResolvedValue(queuedBrowserResponse as never);
    jest.mocked(capabilityClient.getInternalSkillJob)
      .mockResolvedValueOnce(completedJob({ status: 'running' }) as never)
      .mockResolvedValueOnce(completedJob({
        result: JSON.stringify({ url: 'https://example.com/', text: 'Device page text', truncated: false }),
      }) as never);

    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run Browser Control (Internal)'));
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.run).toHaveBeenCalledWith(
      'c8', {}, false, { operation: 'browser_read' },
    ));
    await waitFor(() => expect(capabilityClient.getInternalSkillJob).toHaveBeenCalledWith('job_abc'));
    await waitFor(
      () => expect(screen.getByText(/ডিভাইস কাজ সম্পন্ন: Browser Control \(Internal\)/)).toBeOnTheScreen(),
      { timeout: 3000 },
    );
    expect(capabilityClient.getInternalSkillJob).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Device page text')).toBeOnTheScreen();
  });

  it('shows device job failure errors returned after polling', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([browserCapability] as never);
    jest.mocked(capabilityClient.run).mockResolvedValue(queuedBrowserResponse as never);
    jest.mocked(capabilityClient.getInternalSkillJob).mockResolvedValueOnce(completedJob({
      status: 'failed',
      error: 'Device handler crashed',
    }) as never);

    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run Browser Control (Internal)'));
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.getInternalSkillJob).toHaveBeenCalledWith('job_abc'));
    await waitFor(() => expect(screen.getByText(/ডিভাইস কাজ ব্যর্থ: Browser Control \(Internal\)/)).toBeOnTheScreen());
    expect(screen.getAllByText(/Device handler crashed/).length).toBeGreaterThan(0);
  });

  it('falls back safely when the job status client is unavailable', async () => {
    const client = capabilityClient as unknown as { getInternalSkillJob?: unknown };
    const original = client.getInternalSkillJob;
    client.getInternalSkillJob = undefined;
    try {
      jest.mocked(capabilityClient.list).mockResolvedValue([browserCapability] as never);
      jest.mocked(capabilityClient.run).mockResolvedValue(queuedBrowserResponse as never);
      await render(<CapabilitiesScreen />);
      await fireEvent.press(screen.getByLabelText('Run Browser Control (Internal)'));
      await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
      await waitFor(() => expect(screen.getByText(/ডিভাইস কাজ কিউ হয়েছে: browser_read \(job_abc\)/)).toBeOnTheScreen());
      expect(screen.getByText(/"jobId": "job_abc"/)).toBeOnTheScreen();
    } finally {
      client.getInternalSkillJob = original;
    }
  });

  it('opens an in-app mini-app preview from a completed mini_app_run job with truncation notice', async () => {
    jest.mocked(capabilityClient.list).mockResolvedValue([miniAppCapability] as never);
    jest.mocked(capabilityClient.run).mockResolvedValue(queuedMiniAppResponse as never);
    jest.mocked(capabilityClient.getInternalSkillJob).mockResolvedValueOnce(completedJob({
      id: 'job_mini',
      skillId: 'mini_app_development',
      tool: 'mini_app_run',
      args: { name: 'Notes' },
      result: JSON.stringify({
        name: 'Notes',
        status: 'preview-ready',
        previewPath: 'miniapps/notes/index.html',
        previewHtml: '<h1>Preview body</h1>',
        previewTruncated: true,
      }),
    }) as never);

    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('Run Mini Apps (Internal)'));
    await fireEvent.press(screen.getByLabelText('চালান নিশ্চিত করুন'));
    await waitFor(() => expect(capabilityClient.getInternalSkillJob).toHaveBeenCalledWith('job_mini'));
    await waitFor(() => expect(screen.getByText('মিনি-অ্যাপ প্রিভিউ: Notes')).toBeOnTheScreen());
    expect(screen.getByText(/সংক্ষিপ্ত করা হয়েছে/)).toBeOnTheScreen();
    const webview = screen.getByTestId('mini-app-webview');
    expect(webview.props.source).toEqual({ html: '<h1>Preview body</h1>' });
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'about:blank' })).toBe(true);
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://evil.example/' })).toBe(false);
    expect(webview.props.onShouldStartLoadWithRequest({ url: 'file:///etc/passwd' })).toBe(false);
    await fireEvent.press(screen.getByLabelText('প্রিভিউ বন্ধ করুন'));
    await waitFor(() => expect(screen.queryByText('মিনি-অ্যাপ প্রিভিউ: Notes')).toBeNull());
  });

  it('imports a picked document into the device sandbox and handles picker cancellation', async () => {
    const files = new Map<string, string>([['file:///cache/hello.txt', 'hello']]);
    const dirs = new Set(['file:///docs/', 'file:///docs/internal-skills/', 'file:///docs/internal-skills/files/']);
    jest.mocked(FileSystem.getInfoAsync).mockImplementation(async (uri: string) => {
      if (dirs.has(uri)) return { exists: true, isDirectory: true } as never;
      if (files.has(uri)) return { exists: true, isDirectory: false, size: files.get(uri)!.length } as never;
      return { exists: false, isDirectory: false } as never;
    });
    jest.mocked(FileSystem.readAsStringAsync).mockImplementation(async (uri: string) => files.get(uri) ?? '');
    jest.mocked(FileSystem.writeAsStringAsync).mockImplementation(async (uri: string, contents: string) => {
      files.set(uri, contents);
    });
    jest.mocked(FileSystem.makeDirectoryAsync).mockImplementation(async (uri: string) => {
      dirs.add(uri);
    });
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/hello.txt', name: 'hello.txt', size: 5, mimeType: 'text/plain' }],
    } as never);

    await render(<CapabilitiesScreen />);
    await fireEvent.press(screen.getByLabelText('ডিভাইস ফাইল ইমপোর্ট'));
    await waitFor(() => expect(screen.getByText(/ডিভাইস ফাইলে ইমপোর্ট হয়েছে: imports\/hello\.txt \(5 বাইট\)/)).toBeOnTheScreen());
    expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledWith({
      multiple: false,
      copyToCacheDirectory: true,
    });
    expect(files.get('file:///docs/internal-skills/files/imports/hello.txt')).toBe('hello');

    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: true, assets: null } as never);
    await fireEvent.press(screen.getByLabelText('ডিভাইস ফাইল ইমপোর্ট'));
    await waitFor(() => expect(screen.getByText('ডকুমেন্ট নির্বাচন বাতিল হয়েছে।')).toBeOnTheScreen());
  });
});
