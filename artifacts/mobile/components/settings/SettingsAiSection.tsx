import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { AgentExecutionResult } from '@/lib/assistant/developer';

export type SettingsAiColors = {
  card: string;
  border: string;
  background: string;
  primary: string;
  primaryForeground: string;
  foreground: string;
  mutedForeground: string;
  input: string;
  secondary: string;
};

export type SettingsAiSettings = {
  aiProvider: string;
  aiModel?: string;
  aiFallbackProvider?: string;
  aiFallbackModel?: string;
  onlineAI: boolean;
};

export type SettingsAiSectionProps = {
  colors: SettingsAiColors;
  settings: SettingsAiSettings;
  agentPrompt: string;
  agentBusy: boolean;
  agentResult: AgentExecutionResult | null;
  onChangeAgentPrompt: (value: string) => void;
  onRunAgentTask: (prompt?: string, confirmed?: boolean) => void;
};

export function SettingsAiSection({
  colors,
  settings,
  agentPrompt,
  agentBusy,
  agentResult,
  onChangeAgentPrompt,
  onRunAgentTask,
}: SettingsAiSectionProps) {
  return (
    <>
      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.sectionTitleRow}>
          <Feather name="zap" size={17} color={colors.primary} />
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>AI Provider &amp; Model</Text>
        </View>
        <InfoRow colors={colors} icon="hexagon" label="AI Provider" value="Badboy" />
        <InfoRow colors={colors} icon="cpu" label="Model Selection" value="Badboy007" />
        <Pressable
          onPress={() => Alert.alert('Features Control', `Online AI is currently ${settings.onlineAI ? 'enabled' : 'disabled'}. Change it in Privacy & Personalization below.`)}
          style={styles.accountInfoRow}
          accessibilityRole="button"
        >
          <Feather name="sliders" size={19} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: colors.foreground }]}>Features Control</Text>
            <Text style={[styles.body, { color: colors.mutedForeground }]}>Online AI: {settings.onlineAI ? 'Enabled' : 'Disabled'}</Text>
          </View>
          <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
        </Pressable>
      </View>

      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.sectionTitleRow}>
          <Feather name="cpu" size={17} color={colors.primary} />
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>BADBOY Smart Agent Task Engine</Text>
        </View>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>ভয়েস বা টেক্সট কম্যান্ড দিলে এজেন্ট নিজে উপযুক্ত টুল ও স্মার্ট রিজনিং সিলেক্ট করে লাইভ ওয়েব তথ্যসহ টাস্ক সম্পাদন করে।</Text>
        <TextInput
          value={agentPrompt}
          onChangeText={onChangeAgentPrompt}
          placeholder="যেমন: Search Cloudflare Workers docs / Play a song on YouTube"
          placeholderTextColor={colors.mutedForeground}
          style={[styles.input, { color: colors.foreground, borderColor: colors.input }]}
        />
        <Pressable onPress={() => onRunAgentTask()} disabled={!agentPrompt.trim() || agentBusy} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: !agentPrompt.trim() || agentBusy ? 0.5 : 1 }]}>
          {agentBusy ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Feather name="play-circle" size={15} color={colors.primaryForeground} />}
          <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>টাস্ক রান করুন</Text>
        </Pressable>
        {agentResult ? <AgentResultCard colors={colors} result={agentResult} onConfirm={() => onRunAgentTask(agentResult.prompt, true)} /> : null}
      </View>
    </>
  );
}

function InfoRow({ colors, icon, label, value }: { colors: SettingsAiColors; icon: 'hexagon' | 'cpu' | 'layers'; label: string; value: string }) {
  return (
    <View style={styles.accountInfoRow}>
      <Feather name={icon} size={19} color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>{value}</Text>
      </View>
      <Feather name="check-circle" size={16} color={colors.primary} />
    </View>
  );
}

function AgentResultCard({ colors, result, onConfirm }: { colors: SettingsAiColors; result: AgentExecutionResult; onConfirm: () => void }) {
  return (
    <View style={[styles.planCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
      <View style={styles.resultHeader}>
        <Text style={[styles.resultTitle, { color: colors.foreground }]}>টাস্ক স্ট্যাটাস: {result.state.toUpperCase()} {result.latencyMs ? `(${result.latencyMs}ms)` : ''}</Text>
        <View style={[styles.categoryPill, { backgroundColor: result.state === 'completed' ? colors.primary : colors.secondary }]}>
          <Text style={{ fontSize: 10, fontWeight: '700', color: colors.primaryForeground }}>{result.detectedLanguage.toUpperCase()} · {result.requiresInternet ? 'ONLINE' : 'OFFLINE'}</Text>
        </View>
      </View>
      <Text style={[styles.body, { color: colors.foreground, marginTop: 6 }]}>{result.summary}</Text>
      {result.state === 'permission_pending' && result.confirmationMessage ? (
        <View style={{ marginTop: 8, gap: 6 }}>
          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>{result.confirmationMessage}</Text>
          <Pressable onPress={onConfirm} style={[styles.primaryButton, { backgroundColor: colors.primary }]}><Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>অনুমতি দিন ও সম্পাদন করুন</Text></Pressable>
        </View>
      ) : null}
      {result.logs.length > 0 ? <View style={[styles.logBox, { backgroundColor: colors.card, borderColor: colors.border, marginTop: 8 }]}>{result.logs.map((log, index) => <Text key={`${index}-${log}`} style={[styles.logText, { color: colors.mutedForeground }]}>{log}</Text>)}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  accountInfoRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 9, marginTop: 10 },
  label: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, paddingVertical: 11, marginTop: 8, fontSize: 14 },
  primaryButton: { minHeight: 44, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 6 },
  planCard: { borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 10 },
  resultHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  resultTitle: { fontSize: 13, fontWeight: '700', flex: 1 },
  categoryPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  logBox: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10, gap: 4 },
  logText: { fontSize: 11, fontFamily: 'monospace' },
});
