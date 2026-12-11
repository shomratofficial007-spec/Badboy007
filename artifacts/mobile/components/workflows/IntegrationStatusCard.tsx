import { StyleSheet, Text, View } from 'react-native';

import type { AssistantIntegrationStatus } from '@/lib/assistant/api';
import type { OfflineCapability } from '@/lib/assistant/offlineCapability';

import type { WorkflowColors } from './workflowTheme';

interface IntegrationStatusCardProps {
  colors: WorkflowColors;
  integrationStatus: AssistantIntegrationStatus | null;
  offlineCapability: OfflineCapability;
  statusError?: string | null;
}

/** Readiness table for the server-side integrations used by workflows. */
export function IntegrationStatusCard({
  colors,
  integrationStatus,
  offlineCapability,
  statusError,
}: IntegrationStatusCardProps) {
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Integration Status</Text>
      {integrationStatus ? (
        <>
          {([
            ['Web Research', integrationStatus.research.configured ? 'Configured' : 'Not configured', integrationStatus.research.configured],
            ['Home Assistant', integrationStatus.homeAssistant.configured ? 'Configured' : 'Not configured', integrationStatus.homeAssistant.configured],
            ['Slack', integrationStatus.slack.configured ? 'Configured' : 'Not configured', integrationStatus.slack.configured],
            ['Discord', integrationStatus.discord.configured ? 'Configured' : 'Not configured', integrationStatus.discord.configured],
            ['Google Calendar', integrationStatus.googleCalendar.configured ? 'Configured' : 'Not configured', integrationStatus.googleCalendar.configured],
            ['Telegram (mobile)', 'Managed on device', true],
            ['Offline AI', offlineCapability.mode === 'cached_assistance' ? 'Cached assistance only' : 'Unavailable', false],
          ] as const).map(([label, status, ready]) => (
            <View key={label} style={styles.statusRow}>
              <Text style={[styles.meta, { color: colors.foreground }]}>{label}</Text>
              <Text style={[styles.meta, { color: ready ? colors.primary : colors.mutedForeground }]}>{status}</Text>
            </View>
          ))}
          <Text style={[styles.meta, { color: colors.mutedForeground }]}>
            Provider secrets stay server-side. Smart-home and Slack actions are read-only until secure owner approval is enabled.
          </Text>
        </>
      ) : (
        <Text style={[styles.meta, { color: colors.mutedForeground }]}>
          {statusError
            ? `Integration status could not be loaded: ${statusError}`
            : 'Provider readiness is loading or the backend is unavailable.'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10, marginTop: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  meta: { fontSize: 12, lineHeight: 18 },
});
