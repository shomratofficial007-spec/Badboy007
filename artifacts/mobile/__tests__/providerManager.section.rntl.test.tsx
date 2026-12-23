import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

import { ProviderManagerSection } from '@/components/ProviderManagerSection';
import { SettingsAiSection } from '@/components/settings/SettingsAiSection';
import { DEFAULT_SETTINGS, type AssistantSettings } from '@/lib/assistant/types';

const mockUpdateSettings = jest.fn();
let mockSettings: AssistantSettings = { ...DEFAULT_SETTINGS };
const mockGetProviderApiKey = jest.fn(async (_providerId: string, _expectedBaseUrl?: string): Promise<string | null> => null);
const mockHasStoredProviderApiKey = jest.fn(async (_providerId: string): Promise<boolean> => false);
const mockSaveProviderApiKey = jest.fn(async (_providerId: string, _key: string, _baseUrl?: string) => {});
const mockDeleteProviderApiKey = jest.fn(async (_providerId: string, _baseUrl?: string) => {});
const mockFetchProviderModelEntries = jest.fn(async (
  _baseUrl: string,
  _apiKey: string,
  _providerId: string,
): Promise<Array<{ id: string; capabilities: string[] }>> => [
  { id: 'qwen/qwen3.8-27b', capabilities: ['text', 'tool'] },
  { id: 'llama-3.2-vision', capabilities: ['text', 'vision'] },
]);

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
    secondaryForeground: '#fff',
    accent: '#333',
    accentForeground: '#fff',
  }),
}));
jest.mock('@/context/AssistantContext', () => ({
  useAssistant: () => ({
    settings: mockSettings,
    updateSettings: mockUpdateSettings,
  }),
}));
jest.mock('@/lib/assistant/providerSettings', () => {
  const actual = jest.requireActual('@/lib/assistant/providerSettings');
  return {
    ...actual,
    getProviderApiKey: (providerId: string, expectedBaseUrl?: string) => mockGetProviderApiKey(providerId, expectedBaseUrl),
    hasStoredProviderApiKey: (providerId: string) => mockHasStoredProviderApiKey(providerId),
    saveProviderApiKey: (providerId: string, key: string, baseUrl?: string) => mockSaveProviderApiKey(providerId, key, baseUrl),
    deleteProviderApiKey: (providerId: string, baseUrl?: string) => (
      baseUrl === undefined
        ? mockDeleteProviderApiKey(providerId)
        : mockDeleteProviderApiKey(providerId, baseUrl)
    ),
    fetchProviderModelEntries: (baseUrl: string, apiKey: string, providerId: string) => mockFetchProviderModelEntries(baseUrl, apiKey, providerId),
  };
});

describe('SettingsAiSection branding', () => {
  const colors = {
    background: '#000',
    foreground: '#fff',
    mutedForeground: '#aaa',
    primary: '#00d9ff',
    primaryForeground: '#000',
    card: '#111',
    border: '#333',
    input: '#444',
    secondary: '#222',
  };

  it('always displays Badboy / Badboy007 and hides internal providers, models and fallback rows', async () => {
    const view = await render(
      <SettingsAiSection
        colors={colors}
        settings={{
          aiProvider: 'groq',
          aiModel: 'qwen/qwen3.8-27b',
          aiFallbackProvider: 'gemini',
          aiFallbackModel: 'gemini-2.5-flash',
          onlineAI: true,
        }}
        agentPrompt=""
        agentBusy={false}
        agentResult={null}
        onChangeAgentPrompt={() => {}}
        onRunAgentTask={() => {}}
      />,
    );

    expect(view.getByText('Badboy')).toBeOnTheScreen();
    expect(view.getByText('Badboy007')).toBeOnTheScreen();
    expect(view.queryByText('groq')).toBeNull();
    expect(view.queryByText('qwen/qwen3.8-27b')).toBeNull();
    expect(view.queryByText(/Multi-AI Fallback/)).toBeNull();
    expect(view.queryByText(/gemini/)).toBeNull();
    expect(view.getByText('Features Control')).toBeOnTheScreen();
    expect(view.getByText('Online AI: Enabled')).toBeOnTheScreen();
    expect(view.getByText('BADBOY Smart Agent Task Engine')).toBeOnTheScreen();
  });
});

describe('ProviderManagerSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSettings = {
      ...DEFAULT_SETTINGS,
      aiProvider: 'server',
      aiModel: 'qwen/qwen3.8-27b',
      aiBaseUrl: '',
      localOmniRouteEnabled: false,
    };
    mockGetProviderApiKey.mockResolvedValue(null);
    mockHasStoredProviderApiKey.mockResolvedValue(false);
    mockSaveProviderApiKey.mockResolvedValue(undefined);
    mockDeleteProviderApiKey.mockResolvedValue(undefined);
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: 'qwen/qwen3.8-27b', capabilities: ['text', 'tool'] },
      { id: 'llama-3.2-vision', capabilities: ['text', 'vision'] },
    ]);
  });

  it('defaults OFF and removes all legacy provider, OmniRoute, backup and fallback cards', async () => {
    const view = await render(<ProviderManagerSection />);

    expect(view.getByLabelText('Select / Add Provider')).toBeOnTheScreen();
    expect(view.getByLabelText('Select / Add Provider').props.value).toBe(false);

    // Removed legacy cards must never appear.
    expect(view.queryByText('Owner-managed Server AI')).toBeNull();
    expect(view.queryByText('Server AI')).toBeNull();
    expect(view.queryByText('On-device Local OmniRoute')).toBeNull();
    expect(view.queryByText('Free-only API backup')).toBeNull();
    expect(view.queryByText('openrouter/free')).toBeNull();
    expect(view.queryByText('Multi-AI Fallback Routing')).toBeNull();

    // Provider list, key input and model list remain hidden when OFF.
    expect(view.queryByRole('button', { name: 'Groq' })).toBeNull();
    expect(view.queryByPlaceholderText('Paste your API key')).toBeNull();
  });

  it('expands provider list, saves key to SecureStore, auto-loads models with tags, and saves tapped model', async () => {
    const view = await render(<ProviderManagerSection />);

    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', true);

    expect(view.getByRole('button', { name: 'Groq' })).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'OpenRouter' })).toBeNull();
    expect(view.getByRole('button', { name: 'Google Gemini' })).toBeOnTheScreen();
    expect(view.getByRole('button', { name: 'Custom / Proxy' })).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'Server AI' })).toBeNull();

    // Manual Model ID fallback stays available for catalog-less proxies.
    expect(view.getByLabelText('Manual Model ID')).toBeOnTheScreen();

    await fireEvent.changeText(view.getByLabelText('Groq API Key'), 'gsk-test-secret');
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));

    await waitFor(() => {
      expect(mockSaveProviderApiKey).toHaveBeenCalledWith(
        'groq',
        'gsk-test-secret',
        'https://api.groq.com/openai/v1',
      );
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://api.groq.com/openai/v1',
        'gsk-test-secret',
        'groq',
      );
      expect(view.getByText('qwen/qwen3.8-27b')).toBeOnTheScreen();
      expect(view.getByText('llama-3.2-vision')).toBeOnTheScreen();
    });

    expect(view.getAllByText('Text')).toHaveLength(2);
    expect(view.getByText('Vision')).toBeOnTheScreen();
    expect(view.getByText('Tool')).toBeOnTheScreen();

    mockGetProviderApiKey.mockResolvedValue('gsk-test-secret');
    await fireEvent.press(view.getByRole('button', { name: /llama-3.2-vision/ }));
    expect(mockGetProviderApiKey).toHaveBeenCalledWith('groq', 'https://api.groq.com/openai/v1');
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'llama-3.2-vision',
      localOmniRouteEnabled: false,
    });
  });

  it('auto-loads saved provider models and restores silent Server AI when toggled OFF', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'qwen/qwen3.8-27b',
    };
    mockGetProviderApiKey.mockResolvedValue('gsk-saved-key');

    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(mockGetProviderApiKey).toHaveBeenCalledWith('groq', 'https://api.groq.com/openai/v1');
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://api.groq.com/openai/v1',
        'gsk-saved-key',
        'groq',
      );
      expect(view.getByText('qwen/qwen3.8-27b')).toBeOnTheScreen();
    });

    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', false);
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'server',
      aiBaseUrl: '',
      aiModel: 'qwen/qwen3.8-27b',
      localOmniRouteEnabled: false,
    });
  });

  it('disables legacy local routing when selecting a cloud model or returning to the default route without clearing its URL', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'server',
      localOmniRouteEnabled: true,
      localOmniRouteBaseUrl: 'http://127.0.0.1:8765/v1',
      localOmniRouteModel: 'qwen-local',
    };
    mockGetProviderApiKey.mockResolvedValue('gsk-saved-key');

    const view = await render(<ProviderManagerSection />);
    mockUpdateSettings.mockClear();
    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', true);
    await waitFor(() => {
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://api.groq.com/openai/v1',
        'gsk-saved-key',
        'groq',
      );
      expect(view.getByText('qwen/qwen3.8-27b')).toBeOnTheScreen();
    });
    expect(mockUpdateSettings).toHaveBeenCalledWith({ localOmniRouteEnabled: false });

    mockUpdateSettings.mockClear();
    await fireEvent.press(view.getByRole('button', { name: /qwen\/qwen3\.8-27b/ }));
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'qwen/qwen3.8-27b',
      localOmniRouteEnabled: false,
    });
    expect(mockUpdateSettings.mock.calls[0][0]).not.toHaveProperty('localOmniRouteBaseUrl');
    expect(mockUpdateSettings.mock.calls[0][0]).not.toHaveProperty('localOmniRouteModel');

    mockUpdateSettings.mockClear();
    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', false);
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'server',
      aiBaseUrl: '',
      aiModel: 'qwen/qwen3.8-27b',
      localOmniRouteEnabled: false,
    });
  });

  it('clears old catalog models when the custom proxy URL changes and requires a key saved for the new URL', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    let storedKey: string | null = 'proxy-one-key';
    let storedBaseUrl: string | null = 'https://proxy-one.example.com/v1';
    mockGetProviderApiKey.mockImplementation(async (_providerId: string, expectedBaseUrl?: string) => (
      expectedBaseUrl && expectedBaseUrl === storedBaseUrl ? storedKey : null
    ));
    mockSaveProviderApiKey.mockImplementation(async (_providerId: string, key: string, baseUrl?: string) => {
      storedKey = key;
      storedBaseUrl = baseUrl ?? null;
    });
    mockFetchProviderModelEntries.mockImplementation(async (baseUrl: string) => (
      baseUrl.includes('proxy-two')
        ? [{ id: 'model-b', capabilities: ['text'] }]
        : [{ id: 'model-a', capabilities: ['text'] }]
    ));
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(mockGetProviderApiKey).toHaveBeenCalledWith('custom', 'https://proxy-one.example.com/v1');
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://proxy-one.example.com/v1',
        'proxy-one-key',
        'custom',
      );
      expect(view.getByText('model-a')).toBeOnTheScreen();
    });

    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.example.com/v1'),
      'https://proxy-two.example.com/v1',
    );
    expect(view.queryByText('model-a')).toBeNull();

    // The saved key belongs to proxy-one and must never be sent to proxy-two.
    mockFetchProviderModelEntries.mockClear();
    await fireEvent.press(view.getByRole('button', { name: 'Refresh models' }));
    await waitFor(() => {
      expect(mockGetProviderApiKey).toHaveBeenLastCalledWith('custom', 'https://proxy-two.example.com/v1');
      expect(view.getByText('প্রথমে API Key সংরক্ষণ করুন।')).toBeOnTheScreen();
    });
    expect(mockFetchProviderModelEntries).not.toHaveBeenCalled();

    await fireEvent.changeText(view.getByLabelText('Custom / Proxy API Key'), 'proxy-two-key');
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));
    await waitFor(() => {
      expect(mockSaveProviderApiKey).toHaveBeenCalledWith(
        'custom',
        'proxy-two-key',
        'https://proxy-two.example.com/v1',
      );
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://proxy-two.example.com/v1',
        'proxy-two-key',
        'custom',
      );
      expect(view.getByText('model-b')).toBeOnTheScreen();
    });
    expect(view.queryByText('model-a')).toBeNull();

    mockUpdateSettings.mockClear();
    await fireEvent.press(view.getByRole('button', { name: /model-b/ }));
    expect(mockGetProviderApiKey).toHaveBeenLastCalledWith('custom', 'https://proxy-two.example.com/v1');
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-two.example.com/v1',
      aiModel: 'model-b',
      localOmniRouteEnabled: false,
    });
  });

  it('requires a valid HTTPS base URL before saving a Cloudflare key and binds it to that endpoint', async () => {
    mockGetProviderApiKey.mockResolvedValue(null);
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: '@cf/meta/llama-3.1-8b-instruct', capabilities: ['text'] },
    ]);
    const cfUrl = 'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1';
    const view = await render(<ProviderManagerSection />);

    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', true);
    await fireEvent.press(view.getByRole('button', { name: 'Cloudflare Workers AI' }));
    await fireEvent.changeText(view.getByLabelText('Cloudflare Workers AI API Key'), 'cf-test-key');
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));
    await waitFor(() => {
      expect(view.getByText('Provider API Base URL দিন।')).toBeOnTheScreen();
    });
    expect(mockSaveProviderApiKey).not.toHaveBeenCalled();

    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1'),
      cfUrl,
    );
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));
    await waitFor(() => {
      expect(mockSaveProviderApiKey).toHaveBeenCalledWith('cloudflare', 'cf-test-key', cfUrl);
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(cfUrl, 'cf-test-key', 'cloudflare');
      expect(view.getByText('@cf/meta/llama-3.1-8b-instruct')).toBeOnTheScreen();
    });
  });

  it('filters banned catalog models and never reports success for rejected manual IDs', async () => {
    const bannedModel = ['g', 'pt-4o-mini'].join('');
    mockSettings = {
      ...mockSettings,
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'qwen/qwen3.8-27b',
    };
    mockGetProviderApiKey.mockResolvedValue('gsk-saved-key');
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: bannedModel, capabilities: ['text'] },
      { id: 'qwen/qwen3.8-27b', capabilities: ['text', 'tool'] },
    ]);

    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('qwen/qwen3.8-27b')).toBeOnTheScreen();
    });
    expect(view.queryByText(bannedModel)).toBeNull();

    mockUpdateSettings.mockClear();
    (Alert.alert as jest.Mock).mockClear();
    await fireEvent.changeText(view.getByLabelText('Manual Model ID'), bannedModel);
    await fireEvent.press(view.getByRole('button', { name: 'Save Model ID' }));
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(view.getByRole('alert')).toBeOnTheScreen();

    await fireEvent.changeText(view.getByLabelText('Manual Model ID'), '@cf/meta/llama-3.1-8b-instruct');
    await fireEvent.press(view.getByRole('button', { name: 'Save Model ID' }));
    expect(mockGetProviderApiKey).toHaveBeenLastCalledWith('groq', 'https://api.groq.com/openai/v1');
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: '@cf/meta/llama-3.1-8b-instruct',
      localOmniRouteEnabled: false,
    });
    expect(Alert.alert).toHaveBeenCalledWith('সংরক্ষিত', 'ম্যানুয়াল মডেল সেট করা হয়েছে।');
  });

  it('keeps the current route when manual model save has no stored API key', async () => {
    mockGetProviderApiKey.mockResolvedValue(null);
    const view = await render(<ProviderManagerSection />);

    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', true);
    await fireEvent.press(view.getByRole('button', { name: 'Custom / Proxy' }));
    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.example.com/v1'),
      'https://proxy.example.com/v1',
    );
    await fireEvent.changeText(view.getByLabelText('Manual Model ID'), 'my-local-model');
    mockUpdateSettings.mockClear();
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(view.getByRole('button', { name: 'Save Model ID' }));

    await waitFor(() => {
      expect(view.getByText('প্রথমে API Key সংরক্ষণ করুন।')).toBeOnTheScreen();
    });
    expect(mockGetProviderApiKey).toHaveBeenCalledWith('custom', 'https://proxy.example.com/v1');
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('does not reactivate a provider when toggled OFF during model selection key lookup', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    mockGetProviderApiKey.mockResolvedValue('proxy-saved-key');
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: 'model-a', capabilities: ['text'] },
    ]);
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('model-a')).toBeOnTheScreen();
    });

    let resolveKey: (value: string | null) => void = () => {};
    mockGetProviderApiKey.mockImplementationOnce(() => new Promise((resolve) => {
      resolveKey = resolve;
    }));
    mockUpdateSettings.mockClear();
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(view.getByRole('button', { name: /model-a/ }));
    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', false);
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'server',
      aiBaseUrl: '',
      aiModel: 'qwen/qwen3.8-27b',
      localOmniRouteEnabled: false,
    });

    mockUpdateSettings.mockClear();
    await act(async () => {
      resolveKey('proxy-saved-key');
      await Promise.resolve();
    });

    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('offers a clearly labelled Remove all keys action for a stored legacy key that does not match the current endpoint', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy.example.com/v1',
      aiModel: 'model-a',
    };
    mockGetProviderApiKey.mockResolvedValue(null);
    mockHasStoredProviderApiKey.mockResolvedValue(true);

    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(mockHasStoredProviderApiKey).toHaveBeenCalledWith('custom');
      expect(view.getByRole('button', { name: 'Remove all keys' })).toBeOnTheScreen();
    });
    expect(view.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(mockFetchProviderModelEntries).not.toHaveBeenCalled();

    await fireEvent.press(view.getByRole('button', { name: 'Remove all keys' }));
    await waitFor(() => {
      expect(mockDeleteProviderApiKey).toHaveBeenCalledWith('custom');
      expect(view.queryByRole('button', { name: 'Remove all keys' })).toBeNull();
    });
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'server',
      aiBaseUrl: '',
      aiModel: 'qwen/qwen3.8-27b',
      localOmniRouteEnabled: false,
    });
  });

  it('does not save a manual model from a URL changed during key lookup', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    mockGetProviderApiKey.mockResolvedValue('proxy-saved-key');
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: 'model-a', capabilities: ['text'] },
    ]);
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('model-a')).toBeOnTheScreen();
    });

    let resolveKey: (value: string | null) => void = () => {};
    mockGetProviderApiKey.mockImplementationOnce(() => new Promise((resolve) => {
      resolveKey = resolve;
    }));
    await fireEvent.changeText(view.getByLabelText('Manual Model ID'), 'model-b');
    mockUpdateSettings.mockClear();
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(view.getByRole('button', { name: 'Save Model ID' }));
    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.example.com/v1'),
      'https://proxy-two.example.com/v1',
    );
    await act(async () => {
      resolveKey('proxy-saved-key');
      await Promise.resolve();
    });

    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('keeps the active endpoint key and chat route when saving a key for another endpoint', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    const storedKeys = new Map<string, string>([
      ['https://proxy-one.example.com/v1', 'proxy-one-key'],
    ]);
    mockGetProviderApiKey.mockImplementation(async (_providerId: string, expectedBaseUrl?: string) => (
      expectedBaseUrl ? storedKeys.get(expectedBaseUrl) ?? null : null
    ));
    mockHasStoredProviderApiKey.mockResolvedValue(true);
    mockSaveProviderApiKey.mockImplementation(async (_providerId: string, key: string, baseUrl?: string) => {
      if (baseUrl) storedKeys.set(baseUrl, key);
    });
    mockFetchProviderModelEntries.mockImplementation(async (baseUrl: string) => (
      baseUrl.includes('proxy-two')
        ? [{ id: 'model-b', capabilities: ['text'] }]
        : [{ id: 'model-a', capabilities: ['text'] }]
    ));
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('model-a')).toBeOnTheScreen();
    });
    mockUpdateSettings.mockClear();

    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.example.com/v1'),
      'https://proxy-two.example.com/v1',
    );
    await fireEvent.changeText(view.getByLabelText('Custom / Proxy API Key'), 'proxy-two-key');
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));
    await waitFor(() => {
      expect(mockSaveProviderApiKey).toHaveBeenCalledWith(
        'custom',
        'proxy-two-key',
        'https://proxy-two.example.com/v1',
      );
      expect(view.getByText('model-b')).toBeOnTheScreen();
    });

    // Saving a key for the new URL must not switch the chat route before a
    // model is selected, and the active URL's key must remain available.
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(storedKeys.get('https://proxy-one.example.com/v1')).toBe('proxy-one-key');
    expect(storedKeys.get('https://proxy-two.example.com/v1')).toBe('proxy-two-key');
    expect(await mockGetProviderApiKey('custom', mockSettings.aiBaseUrl)).toBe('proxy-one-key');
  });

  it('finds the stored key for a typed base URL and keeps refresh available for it', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'qwen/qwen3.8-27b',
    };
    const cfUrl = 'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1';
    mockGetProviderApiKey.mockImplementation(async (providerId: string, expectedBaseUrl?: string) => (
      providerId === 'cloudflare' && expectedBaseUrl === cfUrl ? 'cf-saved-key' : null
    ));
    mockHasStoredProviderApiKey.mockImplementation(async (providerId: string) => providerId === 'cloudflare');
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: '@cf/meta/llama-3.1-8b-instruct', capabilities: ['text'] },
    ]);
    const view = await render(<ProviderManagerSection />);

    await fireEvent.press(view.getByRole('button', { name: 'Cloudflare Workers AI' }));
    await waitFor(() => {
      expect(view.getByRole('button', { name: 'Remove all keys' })).toBeOnTheScreen();
    });
    expect(view.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Refresh models' })).toBeNull();

    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1'),
      cfUrl,
    );
    await waitFor(() => {
      expect(mockGetProviderApiKey).toHaveBeenLastCalledWith('cloudflare', cfUrl);
      expect(view.getByRole('button', { name: 'Remove' })).toBeOnTheScreen();
      expect(view.getByRole('button', { name: 'Refresh models' })).toBeOnTheScreen();
      expect(view.getByText('@cf/meta/llama-3.1-8b-instruct')).toBeOnTheScreen();
    });
    expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(cfUrl, 'cf-saved-key', 'cloudflare');
  });

  it('removes only the shown endpoint key and keeps the active chat route working', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    const storedKeys = new Map<string, string>([
      ['https://proxy-one.example.com/v1', 'proxy-one-key'],
      ['https://proxy-two.example.com/v1', 'proxy-two-key'],
    ]);
    mockGetProviderApiKey.mockImplementation(async (_providerId: string, expectedBaseUrl?: string) => (
      expectedBaseUrl ? storedKeys.get(expectedBaseUrl) ?? null : null
    ));
    mockHasStoredProviderApiKey.mockImplementation(async () => storedKeys.size > 0);
    mockDeleteProviderApiKey.mockImplementation(async (_providerId: string, baseUrl?: string) => {
      if (baseUrl) storedKeys.delete(baseUrl);
      else storedKeys.clear();
    });
    mockFetchProviderModelEntries.mockImplementation(async (baseUrl: string) => (
      baseUrl.includes('proxy-two')
        ? [{ id: 'model-b', capabilities: ['text'] }]
        : [{ id: 'model-a', capabilities: ['text'] }]
    ));
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('model-a')).toBeOnTheScreen();
    });
    await fireEvent.changeText(
      view.getByPlaceholderText('https://api.example.com/v1'),
      'https://proxy-two.example.com/v1',
    );
    await waitFor(() => {
      expect(view.getByText('model-b')).toBeOnTheScreen();
      expect(view.getByRole('button', { name: 'Remove' })).toBeOnTheScreen();
    });
    mockUpdateSettings.mockClear();

    await fireEvent.press(view.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(mockDeleteProviderApiKey).toHaveBeenCalledWith(
        'custom',
        'https://proxy-two.example.com/v1',
      );
      expect(view.queryByRole('button', { name: 'Remove' })).toBeNull();
    });

    // Removing proxy-two must not delete proxy-one or reset the active route.
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(storedKeys.get('https://proxy-one.example.com/v1')).toBe('proxy-one-key');
    expect(storedKeys.has('https://proxy-two.example.com/v1')).toBe(false);
    expect(view.getByRole('button', { name: 'Remove all keys' })).toBeOnTheScreen();
  });

  it('resets the chat route only when removing the active endpoint key', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'custom',
      aiBaseUrl: 'https://proxy-one.example.com/v1',
      aiModel: 'model-a',
    };
    const storedKeys = new Map<string, string>([
      ['https://proxy-one.example.com/v1', 'proxy-one-key'],
    ]);
    mockGetProviderApiKey.mockImplementation(async (_providerId: string, expectedBaseUrl?: string) => (
      expectedBaseUrl ? storedKeys.get(expectedBaseUrl) ?? null : null
    ));
    mockHasStoredProviderApiKey.mockImplementation(async () => storedKeys.size > 0);
    mockDeleteProviderApiKey.mockImplementation(async (_providerId: string, baseUrl?: string) => {
      if (baseUrl) storedKeys.delete(baseUrl);
      else storedKeys.clear();
    });
    mockFetchProviderModelEntries.mockResolvedValue([
      { id: 'model-a', capabilities: ['text'] },
    ]);
    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(view.getByText('model-a')).toBeOnTheScreen();
      expect(view.getByRole('button', { name: 'Remove' })).toBeOnTheScreen();
    });
    mockUpdateSettings.mockClear();

    await fireEvent.press(view.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(mockDeleteProviderApiKey).toHaveBeenCalledWith(
        'custom',
        'https://proxy-one.example.com/v1',
      );
      expect(mockUpdateSettings).toHaveBeenCalledWith({
        aiProvider: 'server',
        aiBaseUrl: '',
        aiModel: 'qwen/qwen3.8-27b',
        localOmniRouteEnabled: false,
      });
    });
    expect(storedKeys.size).toBe(0);
    expect(view.queryByRole('button', { name: 'Remove all keys' })).toBeNull();
  });
});
