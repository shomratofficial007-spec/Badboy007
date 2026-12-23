import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

import { SettingsAiSection } from '@/components/settings/SettingsAiSection';
import type { AgentExecutionResult } from '@/lib/assistant/developer';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  card: '#111',
  border: '#333',
  background: '#000',
  primary: '#00d9ff',
  primaryForeground: '#000',
  foreground: '#fff',
  mutedForeground: '#aaa',
  input: '#444',
  secondary: '#222',
};

const permissionResult: AgentExecutionResult = {
  taskId: 'task-1',
  state: 'permission_pending',
  prompt: 'delete a file',
  detectedLanguage: 'en',
  requiresInternet: true,
  requiresConfirmation: true,
  confirmationMessage: 'নিশ্চিত করুন',
  summary: 'একটি কাজের অনুমতি দরকার',
  logs: ['plan ready', 'waiting for approval'],
  latencyMs: 42,
};

describe('SettingsAiSection', () => {
  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  it('renders Badboy branding, agent prompt and forwards the task run', async () => {
    const onChangeAgentPrompt = jest.fn();
    const onRunAgentTask = jest.fn();
    const view = await render(
      <SettingsAiSection
        colors={colors}
        settings={{
          aiProvider: 'server',
          aiModel: 'badboy-fast',
          aiFallbackProvider: 'groq',
          aiFallbackModel: 'fallback-model',
          onlineAI: true,
        }}
        agentPrompt="কাজ করো"
        agentBusy={false}
        agentResult={null}
        onChangeAgentPrompt={onChangeAgentPrompt}
        onRunAgentTask={onRunAgentTask}
      />,
    );

    expect(view.getByText('Server AI')).toBeOnTheScreen();
    expect(view.getByText('badboy-fast')).toBeOnTheScreen();
    expect(view.getByText('groq · fallback-model')).toBeOnTheScreen();
    expect(view.getByText('Badboy')).toBeOnTheScreen();
    expect(view.getByText('Badboy007')).toBeOnTheScreen();
    expect(view.queryByText('Server AI')).toBeNull();
    expect(view.queryByText('badboy-fast')).toBeNull();
    expect(view.queryByText(/Multi-AI Fallback/)).toBeNull();
    expect(view.queryByText(/openrouter/)).toBeNull();
    expect(view.getByText('Online AI: Enabled')).toBeOnTheScreen();

    await fireEvent.press(view.getByText('Features Control'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Features Control',
      'Online AI is currently enabled. Change it in Privacy & Personalization below.',
    );

    await fireEvent.changeText(view.getByPlaceholderText(/Search Cloudflare Workers docs/), 'নতুন কাজ');
    expect(onChangeAgentPrompt).toHaveBeenCalledWith('নতুন কাজ');

    await fireEvent.press(view.getByText('টাস্ক রান করুন'));
    expect(onRunAgentTask).toHaveBeenCalledTimes(1);
  });

  it('hides internal provider details and renders pending confirmation results', async () => {
    const onRunAgentTask = jest.fn();
    const view = await render(
      <SettingsAiSection
        colors={colors}
        settings={{
          aiProvider: 'groq',
          aiFallbackProvider: 'none',
          onlineAI: false,
        }}
        agentPrompt=""
        agentBusy
        agentResult={permissionResult}
        onChangeAgentPrompt={jest.fn()}
        onRunAgentTask={onRunAgentTask}
      />,
    );

    expect(view.getByText('groq')).toBeOnTheScreen();
    expect(view.getByText('Model not selected')).toBeOnTheScreen();
    expect(view.getByText('Disabled')).toBeOnTheScreen();
    expect(view.getByText('Badboy')).toBeOnTheScreen();
    expect(view.getByText('Badboy007')).toBeOnTheScreen();
    expect(view.queryByText('openrouter')).toBeNull();
    expect(view.queryByText('Model not selected')).toBeNull();
    expect(view.queryByText('Disabled')).toBeNull();
    expect(view.getByText('Online AI: Disabled')).toBeOnTheScreen();
    expect(view.getByText(/টাস্ক স্ট্যাটাস: PERMISSION_PENDING \(42ms\)/)).toBeOnTheScreen();
    expect(view.getByText('plan ready')).toBeOnTheScreen();
    expect(view.getByText('waiting for approval')).toBeOnTheScreen();

    await fireEvent.press(view.getByText('অনুমতি দিন ও সম্পাদন করুন'));
    expect(onRunAgentTask).toHaveBeenCalledWith('delete a file', true);
  });

  it('renders a completed result without the confirmation action', async () => {
    const view = await render(
      <SettingsAiSection
        colors={colors}
        settings={{ aiProvider: 'server', onlineAI: true }}
        agentPrompt="done"
        agentBusy={false}
        agentResult={{
          ...permissionResult,
          state: 'completed',
          requiresConfirmation: false,
          requiresInternet: false,
          confirmationMessage: undefined,
          logs: [],
          latencyMs: undefined,
          detectedLanguage: 'bn',
        }}
        onChangeAgentPrompt={jest.fn()}
        onRunAgentTask={jest.fn()}
      />,
    );

    expect(view.getByText(/টাস্ক স্ট্যাটাস: COMPLETED/)).toBeOnTheScreen();
    expect(view.queryByText('অনুমতি দিন ও সম্পাদন করুন')).not.toBeOnTheScreen();
  });
});
