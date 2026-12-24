import { render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatAgentStatusStrip } from '@/components/chat/ChatAgentStatusStrip';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

describe('ChatAgentStatusStrip', () => {
  it('renders nothing when stage and route are empty', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={null}
      />,
    );

    expect(screen.queryByText(/Tool Calling|Local OmniRoute|Groq backup|Server AI/)).toBeNull();
  });

  it('labels a started tool-calling stage', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={{ stage: 'tool-calling', status: 'started' }}
        agentRouteStatus={null}
      />,
    );

    expect(screen.getByText('Tool Calling · চলছে')).toBeOnTheScreen();
  });

  it('capitalizes a completed planner stage', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={{ stage: 'planner', status: 'completed' }}
        agentRouteStatus={null}
      />,
    );

    expect(screen.getByText('Planner · সম্পন্ন')).toBeOnTheScreen();
  });

  it('marks any other stage status as failed', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={{ stage: 'reviewer', status: 'failed' }}
        agentRouteStatus={null}
      />,
    );

    expect(screen.getByText('Reviewer · ব্যর্থ')).toBeOnTheScreen();
  });

  it('shows the local on-device route', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={{ route: 'local' }}
      />,
    );

    expect(screen.getByText('Local OmniRoute · on-device')).toBeOnTheScreen();
  });

  it('shows a Groq backup fallback reason when one is given', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={{ route: 'free-fallback', provider: 'Groq', reason: 'quota' }}
      />,
    );

    expect(screen.getByText('Groq backup · quota')).toBeOnTheScreen();
  });

  it('uses the default backup fallback reason when none is given', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={{ route: 'free-fallback' }}
      />,
    );

    expect(screen.getByText('Groq backup · Local router unavailable')).toBeOnTheScreen();
  });

  it('shows the server provider name', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={{ route: 'worker', provider: 'Groq' }}
      />,
    );

    expect(screen.getByText('Groq')).toBeOnTheScreen();
  });

  it('falls back to Server AI when the worker provider is missing', async () => {
    await render(
      <ChatAgentStatusStrip
        mutedForeground="#aaa"
        agentStageStatus={null}
        agentRouteStatus={{ route: 'worker' }}
      />,
    );

    expect(screen.getByText('Server AI')).toBeOnTheScreen();
  });
});
