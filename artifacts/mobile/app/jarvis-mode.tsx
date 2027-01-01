import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  jarvisAlertKindLabel,
  jarvisAlertText,
  jarvisAnswerChip,
  jarvisBriefingItems,
  jarvisClient,
  jarvisFallsBackToChat,
  jarvisIsOn,
  jarvisIsQuiet,
  jarvisModeHint,
  jarvisModeLabel,
  jarvisPhaseForAnswer,
  jarvisPhaseLabel,
  jarvisPowerTarget,
  jarvisQuietTarget,
  jarvisSendGuard,
  type JarvisBriefing,
  type JarvisChip,
  type JarvisMode,
  type JarvisPendingAlert,
  type JarvisPhase,
  type JarvisState,
} from '@/lib/assistant/jarvisMode';

const COLORS = {
  bg: '#071426',
  card: '#0E1E33',
  border: '#1B3350',
  fg: '#E7F1FF',
  muted: '#8FA6C4',
  primary: '#00D9FF',
  primaryFg: '#04202B',
  danger: '#FF7B7B',
  ok: '#3DDC97',
  warn: '#FFC857',
};

const PHASE_COLORS: Record<JarvisPhase, string> = {
  ambient: COLORS.muted,
  listening: COLORS.primary,
  working: COLORS.warn,
  result: COLORS.ok,
  error: COLORS.danger,
};

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : fallback;
}

/** Counts stay "—" until the Worker really returns them; never a fake 0. */
function countLabel(value: number | null | undefined): string {
  return typeof value === 'number' ? String(value) : '—';
}

/**
 * Deadline rendering without `Intl`: Hermes on older Android builds may lack
 * full ICU data, so the ISO timestamp is sliced deterministically instead.
 */
function formatDeadline(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

/**
 * Jarvis all-in-one control panel (Phase 1).
 *
 * Mode switches write /jarvis/state, the ask box runs the single server-side
 * answer router, and the briefing card shows what the Worker cron delivered.
 * Ordinary messages come back as `no_route` and are handed back to the
 * existing Chat pipeline instead of being re-implemented here.
 */
export default function JarvisModeScreen() {
  const router = useRouter();
  const [state, setState] = useState<JarvisState>({ mode: 'off', updatedAt: null });
  const [briefing, setBriefing] = useState<JarvisBriefing | null>(null);
  const [phase, setPhase] = useState<JarvisPhase>('ambient');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [chip, setChip] = useState<JarvisChip | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<JarvisPendingAlert[]>([]);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextState, nextBriefing] = await Promise.all([jarvisClient.getState(), jarvisClient.getBriefing()]);
      setState(nextState);
      setBriefing(nextBriefing);
      setError(null);
    } catch (cause) {
      setError(errorText(cause, 'Jarvis state could not be loaded.'));
    } finally {
      setLoading(false);
    }
    // The proactive queue is supplementary: a failure here never blanks the panel.
    try {
      setAlerts(await jarvisClient.listPendingAlerts());
      setAlertsError(null);
    } catch (cause) {
      setAlertsError(errorText(cause, 'Proactive alerts could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyMode = useCallback(async (next: JarvisMode) => {
    setSavingMode(true);
    try {
      setState(await jarvisClient.setMode(next));
      setBriefing(await jarvisClient.getBriefing());
      setError(null);
    } catch (cause) {
      setError(errorText(cause, 'Jarvis mode could not be saved.'));
    } finally {
      setSavingMode(false);
    }
  }, []);

  const onSend = useCallback(async () => {
    const guard = jarvisSendGuard(message);
    if (guard) {
      setPhase('error');
      setReply(guard);
      setChip(null);
      return;
    }
    setSending(true);
    setPhase('working');
    setReply('');
    setChip(null);
    setError(null);
    try {
      const answer = await jarvisClient.ask(message);
      const fellBack = jarvisFallsBackToChat(answer.status);
      setPhase(jarvisPhaseForAnswer(answer.status) ?? 'ambient');
      setChip(jarvisAnswerChip(answer));
      setReply(
        answer.reply ||
          (fellBack
            ? 'এটা সাধারণ কথা — Jarvis router কোনো skill ব্যবহার করেনি। উত্তরের জন্য Chat screen থেকে পাঠাও।'
            : ''),
      );
      if (!fellBack) setMessage('');
    } catch (cause) {
      setPhase('error');
      setReply(errorText(cause, 'Jarvis could not answer right now.'));
    } finally {
      setSending(false);
    }
  }, [message]);

  const onMarkRead = useCallback(async () => {
    try {
      await jarvisClient.markBriefingsRead();
      setBriefing(await jarvisClient.getBriefing());
      setError(null);
    } catch (cause) {
      setError(errorText(cause, 'Briefings could not be marked as read.'));
    }
  }, []);

  const onDismissAlert = useCallback(async (alertId: string) => {
    setDismissing(alertId);
    try {
      await jarvisClient.dismissAlert(alertId);
      setAlerts((current) => current.filter((entry) => entry.id !== alertId));
      setAlertsError(null);
    } catch (cause) {
      setAlertsError(errorText(cause, 'That alert could not be dismissed.'));
    } finally {
      setDismissing(null);
    }
  }, []);

  const powerOn = jarvisIsOn(state.mode);
  const quietOn = jarvisIsQuiet(state.mode);
  const items = briefing ? jarvisBriefingItems(briefing) : [];
  const unreadCount = briefing?.unreadDeliveries.length ?? 0;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top', 'left', 'right']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 }}>
        <Pressable
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/');
          }}
          accessibilityRole="button"
          accessibilityLabel="ফিরে যান"
          hitSlop={12}
          style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 4 }}
        >
          <Text style={{ color: COLORS.primary, fontSize: 15, fontWeight: '600' }}>← ফিরে যান</Text>
        </Pressable>
        <Text style={{ color: COLORS.fg, fontSize: 22, fontWeight: '800', marginTop: 4 }}>Jarvis Mode</Text>
        <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 2 }}>
          All-in-one assistant · state, briefing ও orchestrated answer এক জায়গায়।
        </Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 12 }}>
        {error ? (
          <View
            accessibilityRole="alert"
            style={{ backgroundColor: '#3A1620', borderColor: COLORS.danger, borderWidth: 1, borderRadius: 12, padding: 12 }}
          >
            <Text style={{ color: COLORS.danger, fontSize: 13 }}>{error}</Text>
          </View>
        ) : null}

        {/* Mode ---------------------------------------------------------- */}
        <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              accessibilityLabel={`Jarvis mode ${jarvisModeLabel(state.mode)}`}
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: powerOn ? (quietOn ? COLORS.warn : COLORS.ok) : COLORS.muted,
              }}
            />
            <Text style={{ color: COLORS.fg, fontSize: 17, fontWeight: '700', flex: 1 }}>
              {`Jarvis · ${jarvisModeLabel(state.mode)}`}
            </Text>
            {loading ? <ActivityIndicator color={COLORS.primary} size="small" /> : null}
          </View>
          <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 6 }}>{jarvisModeHint(state.mode)}</Text>

          <View style={{ flexDirection: 'row', gap: 16, marginTop: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: COLORS.fg, fontSize: 14, fontWeight: '600' }}>Power</Text>
              <Text style={{ color: COLORS.muted, fontSize: 12 }}>বন্ধ না চালু</Text>
              <Switch
                accessibilityLabel="Jarvis power"
                value={powerOn}
                disabled={savingMode}
                onValueChange={(value) => void applyMode(jarvisPowerTarget(value))}
                trackColor={{ false: COLORS.border, true: COLORS.primary }}
                thumbColor={COLORS.fg}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: COLORS.fg, fontSize: 14, fontWeight: '600' }}>Quiet</Text>
              <Text style={{ color: COLORS.muted, fontSize: 12 }}>নীরব, briefing থামবে</Text>
              <Switch
                accessibilityLabel="Jarvis quiet mode"
                value={quietOn}
                disabled={savingMode || !powerOn}
                onValueChange={(value) => void applyMode(jarvisQuietTarget(value))}
                trackColor={{ false: COLORS.border, true: COLORS.warn }}
                thumbColor={COLORS.fg}
              />
            </View>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            {(['ambient', 'listening', 'working', 'result', 'error'] as JarvisPhase[]).map((entry) => {
              const active = entry === phase;
              return (
                <View
                  key={entry}
                  accessibilityLabel={`phase ${jarvisPhaseLabel(entry)}`}
                  style={{
                    borderWidth: 1,
                    borderColor: active ? PHASE_COLORS[entry] : COLORS.border,
                    backgroundColor: active ? `${PHASE_COLORS[entry]}22` : 'transparent',
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                  }}
                >
                  <Text style={{ color: active ? PHASE_COLORS[entry] : COLORS.muted, fontSize: 12, fontWeight: '700' }}>
                    {jarvisPhaseLabel(entry)}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* Ask ----------------------------------------------------------- */}
        <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
          <Text style={{ color: COLORS.fg, fontSize: 15, fontWeight: '700' }}>Ask Jarvis</Text>
          <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 4 }}>
            Read-only skill সরাসরি চলবে; state বদলানো কাজে Owner & user approval লাগবে।
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <TextInput
              accessibilityLabel="Message for Jarvis"
              value={message}
              onChangeText={setMessage}
              placeholder="e.g. search the web for badboy news"
              placeholderTextColor={COLORS.muted}
              editable={!sending}
              style={{
                flex: 1,
                borderColor: COLORS.border,
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: COLORS.fg,
                fontSize: 14,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send to Jarvis"
              disabled={sending}
              onPress={() => void onSend()}
              style={{
                backgroundColor: sending ? COLORS.border : COLORS.primary,
                borderRadius: 10,
                paddingHorizontal: 16,
                justifyContent: 'center',
                opacity: sending ? 0.6 : 1,
              }}
            >
              <Text style={{ color: COLORS.primaryFg, fontWeight: '800' }}>{sending ? '…' : 'Send'}</Text>
            </Pressable>
          </View>

          {chip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss skill chip"
              onPress={() => setChip(null)}
              style={{
                alignSelf: 'flex-start',
                marginTop: 10,
                borderWidth: 1,
                borderColor: COLORS.primary,
                borderRadius: 999,
                paddingHorizontal: 10,
                paddingVertical: 4,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700' }}>{chip.label}</Text>
              <Feather name="x" size={12} color={COLORS.primary} />
            </Pressable>
          ) : null}

          {reply ? (
            <View style={{ marginTop: 10, borderColor: COLORS.border, borderWidth: 1, borderRadius: 10, padding: 10 }}>
              <Text style={{ color: phase === 'error' ? COLORS.danger : COLORS.fg, fontSize: 13 }}>{reply}</Text>
            </View>
          ) : null}
        </View>

        {/* Briefing ------------------------------------------------------ */}
        <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name="inbox" size={16} color={COLORS.primary} />
            <Text style={{ color: COLORS.fg, fontSize: 15, fontWeight: '700', flex: 1 }}>Briefing</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh Jarvis briefing"
              onPress={() => void refresh()}
              style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}
            >
              <Text style={{ color: COLORS.muted, fontSize: 12, fontWeight: '700' }}>Refresh</Text>
            </Pressable>
          </View>

          <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: 8 }}>
            {briefing?.summary || 'Briefing পাওয়া যায়নি। Worker cron প্রতি ৬ ঘণ্টায় একটি briefing দেয়।'}
          </Text>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <Text style={{ color: COLORS.fg, fontSize: 12 }}>{`Memories: ${countLabel(briefing?.memoryCount)}`}</Text>
            <Text style={{ color: COLORS.fg, fontSize: 12 }}>{`Routines: ${countLabel(briefing?.activeRoutines)}`}</Text>
            <Text style={{ color: COLORS.fg, fontSize: 12 }}>{`Skills on: ${countLabel(briefing?.enabledInternalSkills)}`}</Text>
            <Text style={{ color: briefing?.githubConnected ? COLORS.ok : COLORS.muted, fontSize: 12 }}>
              {`GitHub: ${briefing?.githubConnected ? 'connected' : 'not connected'}`}
            </Text>
          </View>

          {briefing && briefing.upcomingDeadlines.length > 0 ? (
            <View style={{ marginTop: 10, gap: 6 }}>
              <Text style={{ color: COLORS.warn, fontSize: 13, fontWeight: '700' }}>Upcoming deadlines</Text>
              {briefing.upcomingDeadlines.map((deadline) => (
                <View
                  key={`${deadline.alertId}-${deadline.at}`}
                  style={{ borderLeftWidth: 3, borderLeftColor: COLORS.warn, paddingLeft: 8 }}
                >
                  <Text style={{ color: COLORS.fg, fontSize: 13 }}>
                    {`${deadline.title} — ${formatDeadline(deadline.at)}`}
                  </Text>
                </View>
              ))}
              <Text style={{ color: COLORS.muted, fontSize: 11 }}>{`Source: ${briefing.deadlineSource}`}</Text>
            </View>
          ) : null}

          {items.length > 0 ? (
            <View style={{ marginTop: 10, gap: 6 }}>
              {items.map((item) => (
                <View
                  key={item.id}
                  style={{
                    borderLeftWidth: 3,
                    borderLeftColor:
                      item.kind === 'delivery' ? COLORS.primary : item.kind === 'commitment' ? COLORS.ok : COLORS.border,
                    paddingLeft: 8,
                  }}
                >
                  <Text style={{ color: item.kind === 'action' ? COLORS.muted : COLORS.fg, fontSize: 13 }}>{item.text}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {unreadCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mark Jarvis briefings as read"
              onPress={() => void onMarkRead()}
              style={{
                marginTop: 12,
                backgroundColor: COLORS.primary,
                borderRadius: 10,
                paddingVertical: 10,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 13 }}>
                {unreadCount}টি briefing পড়া হয়েছে মনে করো
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* Proactive alerts --------------------------------------------- */}
        {alertsError || alerts.length > 0 ? (
          <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Feather name="bell" size={16} color={COLORS.warn} />
              <Text style={{ color: COLORS.fg, fontSize: 15, fontWeight: '700', flex: 1 }}>Proactive alerts</Text>
              <Text style={{ color: COLORS.muted, fontSize: 12 }}>{`${alerts.length} pending`}</Text>
            </View>

            {alertsError ? (
              <Text accessibilityRole="alert" style={{ color: COLORS.danger, fontSize: 12, marginTop: 8 }}>
                {alertsError}
              </Text>
            ) : null}

            {alerts.map((alert) => (
              <View key={alert.id} style={{ marginTop: 10, borderLeftWidth: 3, borderLeftColor: COLORS.warn, paddingLeft: 8 }}>
                <Text style={{ color: COLORS.warn, fontSize: 12, fontWeight: '700' }}>
                  {jarvisAlertKindLabel(alert.kind)}
                </Text>
                <Text style={{ color: COLORS.fg, fontSize: 13 }}>{jarvisAlertText(alert)}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Dismiss alert ${alert.id}`}
                  disabled={dismissing === alert.id}
                  onPress={() => void onDismissAlert(alert.id)}
                  style={{
                    alignSelf: 'flex-start',
                    marginTop: 6,
                    borderWidth: 1,
                    borderColor: COLORS.border,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    opacity: dismissing === alert.id ? 0.6 : 1,
                  }}
                >
                  <Text style={{ color: COLORS.muted, fontSize: 12, fontWeight: '700' }}>Dismiss</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
