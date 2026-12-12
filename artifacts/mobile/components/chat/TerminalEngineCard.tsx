import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { TerminalCapability } from '@/lib/assistant/terminalEnginePolicy';
import type { TerminalLogEntry } from '@/lib/assistant/terminalLog';

import type { ChatColors } from './chatTheme';

export type TerminalEngineUiState = 'idle' | 'starting' | 'running' | 'stopping' | 'error';

interface TerminalEngineCardProps {
  colors: ChatColors & { destructive: string };
  capability: TerminalCapability;
  engineState: TerminalEngineUiState;
  errorMessage?: string | null;
  logs: TerminalLogEntry[];
  logsOpen: boolean;
  onEnable: () => void;
  onDisable: () => void;
  onToggleLogs: () => void;
  onOpenBatterySettings?: () => void;
}

export function TerminalEngineCard({
  colors,
  capability,
  engineState,
  errorMessage,
  logs,
  logsOpen,
  onEnable,
  onDisable,
  onToggleLogs,
  onOpenBatterySettings,
}: TerminalEngineCardProps) {
  const running = engineState === 'running';
  const busy = engineState === 'starting' || engineState === 'stopping';

  return (
    <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View style={styles.titleRow}>
        <Feather name="terminal" size={17} color={colors.primary} />
        <Text style={[styles.title, { color: colors.foreground }]}>Native Terminal Engine</Text>
      </View>
      <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: '700' }}>
        ইঞ্জিন স্ট্যাটাস: {capability.statusLabel}
      </Text>
      <Text style={[styles.meta, { color: colors.mutedForeground }]}>
        OS: {capability.osLabel} · RAM: {capability.ramLabel}
      </Text>
      {!capability.supported ? (
        capability.reasons.map((reason) => (
          <Text key={reason} style={[styles.meta, { color: colors.destructive }]}>{reason}</Text>
        ))
      ) : null}
      {errorMessage ? (
        <Text style={[styles.meta, { color: colors.destructive }]}>{errorMessage}</Text>
      ) : null}

      {capability.supported && !running ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enable Native Terminal Engine"
          disabled={busy}
          onPress={onEnable}
          style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
        >
          {engineState === 'starting' ? (
            <ActivityIndicator size="small" color={colors.primaryForeground} />
          ) : null}
          <Text style={{ color: colors.primaryForeground, fontWeight: '700', fontSize: 13 }}>
            {engineState === 'starting' ? 'ইনস্টল হচ্ছে...' : 'Enable Native Terminal Engine'}
          </Text>
        </Pressable>
      ) : null}

      {running ? (
        <View style={styles.runningRow}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: '700' }}>রেডি</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="টার্মিনাল লগ দেখুন"
            onPress={onToggleLogs}
            style={[styles.iconButton, { borderColor: colors.border }]}
          >
            <Feather name="terminal" size={16} color={colors.foreground} />
          </Pressable>
          {onOpenBatterySettings ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Battery settings খুলুন"
              onPress={onOpenBatterySettings}
              style={[styles.iconButton, { borderColor: colors.border }]}
            >
              <Feather name="battery" size={16} color={colors.foreground} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Disable terminal engine"
            onPress={onDisable}
            style={[styles.secondaryButton, { borderColor: colors.border }]}
          >
            <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700' }}>Disable</Text>
          </Pressable>
        </View>
      ) : null}

      {running && logsOpen ? (
        <ScrollView style={[styles.logBox, { borderColor: colors.border }]} nestedScrollEnabled>
          {logs.length === 0 ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>লগ খালি</Text>
          ) : (
            logs.map((entry) => (
              <Text key={entry.id} selectable style={[styles.logLine, { color: colors.foreground }]}>
                {entry.text}
              </Text>
            ))
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 14, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 18 },
  primaryButton: {
    minHeight: 44, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 4,
  },
  runningRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  iconButton: { width: 38, height: 38, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  secondaryButton: { minHeight: 38, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  logBox: { maxHeight: 180, borderWidth: 1, borderRadius: 10, padding: 10 },
  logLine: { fontSize: 11, lineHeight: 16, fontFamily: 'monospace' },
});
