import { render, screen } from '@testing-library/react-native';
import React from 'react';

import { IntegrationStatusCard } from '@/components/workflows/IntegrationStatusCard';
import type { AssistantIntegrationStatus } from '@/lib/assistant/api';

const colors = {
  background: '#000',
  card: '#111',
  border: '#333',
  foreground: '#fff',
  mutedForeground: '#aaa',
  primary: '#00d9ff',
  primaryForeground: '#000',
  secondary: '#222',
};

const integrationStatus: AssistantIntegrationStatus = {
  research: { configured: true, mode: 'ready' },
  homeAssistant: { configured: false, mode: 'unconfigured' },
  slack: { configured: true, mode: 'ready' },
  discord: { configured: false, mode: 'unconfigured' },
  googleCalendar: { configured: true, mode: 'ready' },
  telegram: { configured: false, mode: 'unconfigured' },
  writesRequireOwnerApproval: true,
  providerSecretsStayServerSide: true,
};

const offlineCapability = {
  available: false,
  mode: 'cached_assistance' as const,
  reason: 'cached only',
};

describe('IntegrationStatusCard', () => {
  it('renders configured and missing providers', async () => {
    await render(
      <IntegrationStatusCard
        colors={colors}
        integrationStatus={integrationStatus}
        offlineCapability={offlineCapability}
      />,
    );

    expect(screen.getByText('Integration Status')).toBeOnTheScreen();
    expect(screen.getByText('Web Research')).toBeOnTheScreen();
    expect(screen.getByText('Home Assistant')).toBeOnTheScreen();
    expect(screen.getByText('Cached assistance only')).toBeOnTheScreen();
    expect(screen.getAllByText('Configured')).toHaveLength(3);
    expect(screen.getAllByText('Not configured')).toHaveLength(2);
  });

  it('shows the loading fallback when status is unavailable', async () => {
    await render(
      <IntegrationStatusCard
        colors={colors}
        integrationStatus={null}
        offlineCapability={offlineCapability}
      />,
    );

    expect(
      screen.getByText('Provider readiness is loading or the backend is unavailable.'),
    ).toBeOnTheScreen();
  });

  it('shows the load failure inside the card instead of an endless loading message', async () => {
    // Regression (real device): a failed status request left this card on the
    // loading text forever while the actual error was rendered far below the
    // builder form, out of sight.
    await render(
      <IntegrationStatusCard
        colors={colors}
        integrationStatus={null}
        offlineCapability={offlineCapability}
        statusError="Endpoint not found."
      />,
    );

    expect(
      screen.getByText('Integration status could not be loaded: Endpoint not found.'),
    ).toBeOnTheScreen();
    expect(
      screen.queryByText('Provider readiness is loading or the backend is unavailable.'),
    ).not.toBeOnTheScreen();
  });
});
