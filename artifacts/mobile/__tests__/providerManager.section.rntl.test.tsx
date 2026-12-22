import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

import { ProviderManagerSection } from '@/components/ProviderManagerSection';
import { SettingsAiSection } from '@/components/settings/SettingsAiSection';
import { DEFAULT_SETTINGS, type AssistantSettings } from '@/lib/assistant/types';

const mockUpdateSettings = jest.fn();
let mockSettings: AssistantSettings = { ...DEFAULT_SETTINGS };
const mockGetProviderApiKey = jest.fn(async (_providerId: string): Promise<string | null> => null);
const mockSaveProviderApiKey = jest.fn(async (_providerId: string, _key: string) => {});
const mockDeleteProviderApiKey = jest.fn(async (_providerId: string) => {});
const mockFetchProviderModelEntries = jest.fn(async () => [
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
    getProviderApiKey: (providerId: string) => mockGetProviderApiKey(providerId),
    saveProviderApiKey: (providerId: string, key: string) => mockSaveProviderApiKey(providerId, key),
    deleteProviderApiKey: (providerId: string) => mockDeleteProviderApiKey(providerId),
    fetchProviderModelEntries: (...args: unknown[]) => mockFetchProviderModelEntries(...(args as [])),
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
    expect(view.getByRole('button', { name: 'OpenRouter' })).toBeOnTheScreen();
    expect(view.getByRole('button', { name: 'Google Gemini' })).toBeOnTheScreen();
    expect(view.getByRole('button', { name: 'Custom / Proxy' })).toBeOnTheScreen();
    expect(view.queryByRole('button', { name: 'Server AI' })).toBeNull();

    // Manual model typing box is gone.
    expect(view.queryByPlaceholderText(/Model ID/i)).toBeNull();

    await fireEvent.changeText(view.getByLabelText('Groq API Key'), 'gsk-test-secret');
    await fireEvent.press(view.getByRole('button', { name: 'Save API Key' }));

    await waitFor(() => {
      expect(mockSaveProviderApiKey).toHaveBeenCalledWith('groq', 'gsk-test-secret');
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

    await fireEvent.press(view.getByRole('button', { name: /llama-3.2-vision/ }));
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'groq',
      aiBaseUrl: 'https://api.groq.com/openai/v1',
      aiModel: 'llama-3.2-vision',
    });
  });

  it('auto-loads saved provider models and restores silent Server AI when toggled OFF', async () => {
    mockSettings = {
      ...mockSettings,
      aiProvider: 'openrouter',
      aiBaseUrl: 'https://openrouter.ai/api/v1',
      aiModel: 'qwen/qwen3.8-27b',
    };
    mockGetProviderApiKey.mockResolvedValue('or-saved-key');

    const view = await render(<ProviderManagerSection />);
    await waitFor(() => {
      expect(mockFetchProviderModelEntries).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1',
        'or-saved-key',
        'openrouter',
      );
      expect(view.getByText('qwen/qwen3.8-27b')).toBeOnTheScreen();
    });

    await fireEvent(view.getByLabelText('Select / Add Provider'), 'valueChange', false);
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      aiProvider: 'server',
      aiBaseUrl: '',
      aiModel: 'qwen/qwen3.8-27b',
    });
  });
});
