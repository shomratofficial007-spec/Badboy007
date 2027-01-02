import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  jarvisAlertIsScheduled,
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
  jarvisRoutineKindLabel,
  jarvisSendGuard,
  type JarvisBriefing,
  type JarvisChip,
  type JarvisCommitment,
  type JarvisManualAlertKind,
  type JarvisMode,
  type JarvisPendingAlert,
  type JarvisPhase,
  type JarvisRoutine,
  type JarvisState,
} from '@/lib/assistant/jarvisMode';
import { registerJarvisPushAfterPermission } from '@/lib/assistant/jarvisPushRegistration';
import { useAssistant } from '@/context/AssistantContext';
import { dictateOnce, getVoiceErrorMessage, speak, stopSpeaking } from '@/lib/assistant/voice';
import {
  decideProactiveSpeech,
  findFocusedJarvisAlert,
  parseAlertIdParam,
  resolveJarvisVoiceLocale,
  submitVoiceTranscriptUnified,
  summarizeAlertsForSpeech,
} from '@/lib/assistant/jarvisVoicePhase3';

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

/** Quick schedule targets for the reminder composer (device-local choices, stored as ISO/UTC). */
function inOneHourIso(now: Date = new Date()): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
}

function tomorrowNineAmIso(now: Date = new Date()): string {
  const target = new Date(now);
  target.setDate(target.getDate() + 1);
  target.setHours(9, 0, 0, 0);
  return target.toISOString();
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
  // Phase 2 leftover: notification tap lands here with ?alertId=… — resolve
  // it against the fetched alerts below and open that alert in context.
  const routeParams = useLocalSearchParams<{ alertId?: string | string[] }>();
  const focusedAlertId = parseAlertIdParam(routeParams.alertId);
  const { settings } = useAssistant();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const stopDictationRef = useRef<(() => void) | null>(null);
  const spokenAlertIdsRef = useRef<Set<string>>(new Set());
  const alertModeRef = useRef<JarvisMode>('off');
  const [talking, setTalking] = useState(false);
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
  const [commitments, setCommitments] = useState<JarvisCommitment[]>([]);
  const [commitmentsError, setCommitmentsError] = useState<string | null>(null);
  const [commitmentDraft, setCommitmentDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [commitmentBusy, setCommitmentBusy] = useState(false);
  const [reminderDraft, setReminderDraft] = useState('');
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderAt, setReminderAt] = useState<string | null>(null);
  const [reminderWhen, setReminderWhen] = useState<'now' | 'hour' | 'tomorrow'>('now');
  const [scheduledAlerts, setScheduledAlerts] = useState<JarvisPendingAlert[]>([]);
  const [commitmentQuery, setCommitmentQuery] = useState('');
  const [manualKind, setManualKind] = useState<JarvisManualAlertKind>('deadline_soon');
  const [manualTitle, setManualTitle] = useState('');
  const [manualMessage, setManualMessage] = useState('');
  const [manualAt, setManualAt] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [routines, setRoutines] = useState<JarvisRoutine[]>([]);
  const [routinesError, setRoutinesError] = useState<string | null>(null);
  const [routineName, setRoutineName] = useState('');
  const [routineKind, setRoutineKind] = useState<JarvisRoutine['kind']>('briefing');
  const [routineSchedule, setRoutineSchedule] = useState('');
  const [routineBusy, setRoutineBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [nextState, nextBriefing] = await Promise.all([jarvisClient.getState(), jarvisClient.getBriefing()]);
      alertModeRef.current = nextState.mode;
      setState(nextState);
      setBriefing(nextBriefing);
      setError(null);
    } catch (cause) {
      setError(errorText(cause, 'Jarvis state could not be loaded.'));
    } finally {
      setLoading(false);
    }
    // Supplementary sections: a failure here never blanks the panel.
    try {
      const delivered = await jarvisClient.listPendingAlerts();
      setAlerts(delivered);
      setAlertsError(null);
      // Phase 3 proactive speech: speak each newly delivered alert once,
      // only in ambient mode with the setting on (quiet/off/recording skip
      // via decideProactiveSpeech). Mode comes from the server state above.
      const current = settingsRef.current;
      if (current.voiceOutputEnabled && delivered.length > 0) {
        const fresh = delivered.filter((alert) => !spokenAlertIdsRef.current.has(alert.id));
        const decision = decideProactiveSpeech({
          mode: alertModeRef.current,
          speakAlertsEnabled: current.jarvisSpeakAlerts === true,
          userSpeaking: false,
        });
        if (decision.speak && fresh.length > 0) {
          fresh.forEach((alert) => spokenAlertIdsRef.current.add(alert.id));
          const text = summarizeAlertsForSpeech(fresh);
          if (text) {
            const locale = resolveJarvisVoiceLocale(current.jarvisVoiceLanguage, current.voiceLanguage).ttsLocale;
            speak(text, locale, {}, current.voiceIdentifier ?? undefined);
          }
        }
      }
    } catch (cause) {
      setAlertsError(errorText(cause, 'Proactive alerts could not be loaded.'));
    }
    try {
      setCommitments(await jarvisClient.listCommitments());
      setCommitmentsError(null);
    } catch (cause) {
      setCommitmentsError(errorText(cause, 'Commitments could not be loaded.'));
    }
    try {
      setRoutines(await jarvisClient.listRoutines());
      setRoutinesError(null);
    } catch (cause) {
      setRoutinesError(errorText(cause, 'Routines could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const pushRegistrationStarted = useRef(false);
  useEffect(() => {
    if (pushRegistrationStarted.current) return;
    if (state.mode === 'off' || state.mode === 'quiet') return;
    pushRegistrationStarted.current = true;
    // Only after Jarvis is on: permission is requested once, and failure
    // leaves the local pending-alert fallback untouched.
    void registerJarvisPushAfterPermission(Platform.OS).catch(() => undefined);
  }, [state.mode]);

  const applyMode = useCallback(async (next: JarvisMode) => {
    setSavingMode(true);
    try {
      setState(await jarvisClient.setMode(next));
      alertModeRef.current = next;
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

  // Phase 3 "Talk to Jarvis": voice transcript enters the SAME unified flow
  // as typed text here (Jarvis router first, then the chat fallback) — and
  // the Chat screens send voice through their normal typed-send pipeline,
  // so no chat (main or Developer) needs a separate voice-only path.
  const onTalk = useCallback(async () => {
    if (talking) {
      stopDictationRef.current?.();
      stopDictationRef.current = null;
      stopSpeaking();
      setTalking(false);
      return;
    }
    const current = settingsRef.current;
    if (!current.voiceProcessingConsent || !current.voiceInputEnabled) {
      setPhase('error');
      setReply('ভয়েস ব্যবহারের জন্য Settings-এ Voice Consent ও Voice Input চালু করুন।');
      return;
    }
    stopSpeaking();
    setTalking(true);
    setError(null);
    const locale = resolveJarvisVoiceLocale(current.jarvisVoiceLanguage, current.voiceLanguage).sttLocale;
    stopDictationRef.current = dictateOnce({
      lang: locale,
      continuous: false,
      onTranscript: (transcript, isFinal) => {
        const clean = transcript.trim().slice(0, 4000);
        if (clean) setMessage(clean);
        if (!isFinal || !clean) return;
        setTalking(false);
        stopDictationRef.current = null;
        setSending(true);
        setPhase('working');
        setReply('');
        setChip(null);
        void submitVoiceTranscriptUnified(clean, {
          askJarvis: (text) => jarvisClient.ask(text),
          // Ordinary chat belongs to the Chat screen pipeline; hand off there
          // exactly as a typed `no_route` turn does.
          sendChat: async () => {
            setPhase('ambient');
            setChip(null);
            setReply('এটা সাধারণ কথা — Jarvis router কোনো skill ব্যবহার করেনি। উত্তরের জন্য Chat screen থেকে পাঠাও।');
            router.push('/(tabs)');
            return true;
          },
        })
          .then((result) => {
            if (result.via === 'jarvis-router') {
              setPhase(jarvisPhaseForAnswer(result.answer.status) ?? 'ambient');
              setChip(jarvisAnswerChip(result.answer));
              setReply(result.answer.reply);
              setMessage('');
            }
          })
          .catch((cause) => {
            setPhase('error');
            setReply(errorText(cause, 'Jarvis could not answer right now.'));
          })
          .finally(() => setSending(false));
      },
      onDone: () => {
        setTalking(false);
        stopDictationRef.current = null;
      },
      onError: (errorType) => {
        setTalking(false);
        stopDictationRef.current = null;
        setPhase('error');
        setReply(getVoiceErrorMessage(errorType));
      },
    });
  }, [talking, router]);

  useEffect(() => () => {
    stopDictationRef.current?.();
    stopDictationRef.current = null;
  }, []);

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

  const onAddCommitment = useCallback(async () => {
    const draft = commitmentDraft.trim();
    if (!draft) {
      setCommitmentsError('Commitment খালি — কিছু লিখে Add চাপুন।');
      return;
    }
    setCommitmentBusy(true);
    try {
      const created = await jarvisClient.createCommitment(draft);
      if (created) setCommitments((current) => [created, ...current]);
      setCommitmentDraft('');
      setCommitmentsError(null);
    } catch (cause) {
      setCommitmentsError(errorText(cause, 'The commitment could not be saved.'));
    } finally {
      setCommitmentBusy(false);
    }
  }, [commitmentDraft]);

  const onSaveCommitment = useCallback(async (commitmentId: string) => {
    const draft = editDraft.trim();
    if (!draft) {
      setCommitmentsError('Commitment খালি — কিছু লিখুন বা Cancel চাপুন।');
      return;
    }
    setCommitmentBusy(true);
    try {
      const updated = await jarvisClient.updateCommitment(commitmentId, draft);
      if (updated) {
        // The Worker supersedes: the correction is a new row with a new id.
        setCommitments((current) => [updated, ...current.filter((entry) => entry.id !== commitmentId)]);
      }
      setEditingId(null);
      setEditDraft('');
      setCommitmentsError(null);
    } catch (cause) {
      setCommitmentsError(errorText(cause, 'The commitment could not be corrected.'));
    } finally {
      setCommitmentBusy(false);
    }
  }, [editDraft]);

  const onDeleteCommitment = useCallback(async (commitmentId: string) => {
    setCommitmentBusy(true);
    try {
      await jarvisClient.removeCommitment(commitmentId);
      setCommitments((current) => current.filter((entry) => entry.id !== commitmentId));
      setCommitmentsError(null);
    } catch (cause) {
      setCommitmentsError(errorText(cause, 'The commitment could not be deleted.'));
    } finally {
      setCommitmentBusy(false);
    }
  }, []);

  const onSetReminder = useCallback(async () => {
    const draft = reminderDraft.trim();
    if (!draft) {
      setAlertsError('Reminder খালি — কিছু লিখে Set reminder চাপুন।');
      return;
    }
    setReminderBusy(true);
    try {
      const alert = await jarvisClient.createReminder(draft, undefined, reminderAt ?? undefined);
      if (alert) {
        // A scheduled reminder is queued for later: show it as scheduled, not delivered.
        if (jarvisAlertIsScheduled(alert)) setScheduledAlerts((current) => [alert, ...current]);
        else setAlerts((current) => [alert, ...current]);
      }
      setReminderDraft('');
      setReminderAt(null);
      setReminderWhen('now');
      setAlertsError(null);
    } catch (cause) {
      setAlertsError(errorText(cause, 'The reminder could not be set.'));
    } finally {
      setReminderBusy(false);
    }
  }, [reminderDraft, reminderAt]);

  const onSearchCommitments = useCallback(async (text: string) => {
    setCommitmentQuery(text);
    try {
      setCommitments(await jarvisClient.listCommitments(text.trim() ? { query: text.trim() } : undefined));
      setCommitmentsError(null);
    } catch (cause) {
      setCommitmentsError(errorText(cause, 'Commitments could not be searched.'));
    }
  }, []);

  const onQueueAlert = useCallback(async () => {
    const title = manualTitle.trim();
    const message = manualMessage.trim();
    const at = manualAt.trim();
    if (!title && !message) {
      setAlertsError('Title বা message লিখুন — খালি alert queue করা যাবে না।');
      return;
    }
    if (manualKind === 'deadline_soon' && !at) {
      setAlertsError('Deadline-এর জন্য তারিখ/সময় (ISO) বাধ্যতামূলক — যেমন 2027-01-05T09:00:00Z।');
      return;
    }
    if (at && !Number.isFinite(Date.parse(at))) {
      setAlertsError('তারিখ/সময় ISO format-এ দিন — যেমন 2027-01-05T09:00:00Z।');
      return;
    }
    setManualBusy(true);
    try {
      const alert = await jarvisClient.createAlert({
        kind: manualKind,
        ...(title ? { title } : {}),
        ...(message ? { message } : {}),
        ...(at ? { at } : {}),
      });
      if (alert) {
        if (jarvisAlertIsScheduled(alert)) setScheduledAlerts((current) => [alert, ...current]);
        else setAlerts((current) => [alert, ...current]);
      }
      setManualTitle('');
      setManualMessage('');
      setManualAt('');
      setAlertsError(null);
    } catch (cause) {
      setAlertsError(errorText(cause, 'The alert could not be queued.'));
    } finally {
      setManualBusy(false);
    }
  }, [manualKind, manualTitle, manualMessage, manualAt]);

  const onAddRoutine = useCallback(async () => {
    const name = routineName.trim();
    if (!name) {
      setRoutinesError('Routine-এর নাম খালি — কিছু লিখে Add routine চাপুন।');
      return;
    }
    setRoutineBusy(true);
    try {
      const created = await jarvisClient.createRoutine({
        name,
        kind: routineKind,
        schedule: routineSchedule.trim() ? routineSchedule.trim() : null,
      });
      if (created) setRoutines((current) => [created, ...current]);
      setRoutineName('');
      setRoutineSchedule('');
      setRoutinesError(null);
    } catch (cause) {
      setRoutinesError(errorText(cause, 'The routine could not be saved.'));
    } finally {
      setRoutineBusy(false);
    }
  }, [routineName, routineKind, routineSchedule]);

  const onToggleRoutine = useCallback(async (routineId: string, active: boolean) => {
    setRoutineBusy(true);
    try {
      const updated = await jarvisClient.updateRoutine(routineId, { active });
      if (updated) setRoutines((current) => current.map((entry) => (entry.id === routineId ? updated : entry)));
      setRoutinesError(null);
    } catch (cause) {
      setRoutinesError(errorText(cause, 'The routine could not be updated.'));
    } finally {
      setRoutineBusy(false);
    }
  }, []);

  const onDeleteRoutine = useCallback(async (routineId: string) => {
    setRoutineBusy(true);
    try {
      await jarvisClient.removeRoutine(routineId);
      setRoutines((current) => current.filter((entry) => entry.id !== routineId));
      setRoutinesError(null);
    } catch (cause) {
      setRoutinesError(errorText(cause, 'The routine could not be deleted.'));
    } finally {
      setRoutineBusy(false);
    }
  }, []);

  const powerOn = jarvisIsOn(state.mode);
  const quietOn = jarvisIsQuiet(state.mode);
  const items = briefing ? jarvisBriefingItems(briefing) : [];
  const unreadCount = briefing?.unreadDeliveries.length ?? 0;
  const focusedAlert = findFocusedJarvisAlert(alerts, scheduledAlerts, focusedAlertId);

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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Talk to Jarvis"
              disabled={sending}
              onPress={() => void onTalk()}
              style={{
                backgroundColor: talking ? COLORS.danger : COLORS.card,
                borderColor: COLORS.border,
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                justifyContent: 'center',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                opacity: sending ? 0.6 : 1,
              }}
            >
              <Feather name="mic" size={15} color={talking ? '#FFFFFF' : COLORS.primary} />
              <Text style={{ color: talking ? '#FFFFFF' : COLORS.fg, fontWeight: '700' }}>{talking ? 'Listening…' : 'Talk'}</Text>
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
                    borderLeftColor: item.kind === 'delivery' ? COLORS.primary : COLORS.border,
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

        {/* Commitments ---------------------------------------------------- */}
        <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name="check-circle" size={16} color={COLORS.ok} />
            <Text style={{ color: COLORS.fg, fontSize: 15, fontWeight: '700', flex: 1 }}>Commitments</Text>
            <Text style={{ color: COLORS.muted, fontSize: 12 }}>{`${commitments.length} saved`}</Text>
          </View>
          <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 4 }}>
            Owner & user এর নিজের লেখা প্রতিশ্রুতি — যোগ, সংশোধন বা মুছুন।
          </Text>

          {commitmentsError ? (
            <Text accessibilityRole="alert" style={{ color: COLORS.danger, fontSize: 12, marginTop: 8 }}>
              {commitmentsError}
            </Text>
          ) : null}

          <TextInput
            accessibilityLabel="Search commitments"
            value={commitmentQuery}
            onChangeText={(text) => void onSearchCommitments(text)}
            placeholder="Commitment খুঁজুন (search)"
            placeholderTextColor={COLORS.muted}
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 10,
            }}
          />

          {commitments.map((entry) => (
            <View key={entry.id} style={{ marginTop: 10, borderLeftWidth: 3, borderLeftColor: COLORS.ok, paddingLeft: 8 }}>
              {editingId === entry.id ? (
                <>
                  <TextInput
                    accessibilityLabel={`Edit commitment ${entry.id}`}
                    value={editDraft}
                    onChangeText={setEditDraft}
                    editable={!commitmentBusy}
                    placeholder="Commitment সংশোধন করুন"
                    placeholderTextColor={COLORS.muted}
                    style={{
                      borderWidth: 1,
                      borderColor: COLORS.border,
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      color: COLORS.fg,
                      fontSize: 14,
                    }}
                  />
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Save commitment ${entry.id}`}
                      disabled={commitmentBusy}
                      onPress={() => void onSaveCommitment(entry.id)}
                      style={{
                        backgroundColor: commitmentBusy ? COLORS.border : COLORS.ok,
                        borderRadius: 8,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        opacity: commitmentBusy ? 0.6 : 1,
                      }}
                    >
                      <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 12 }}>Save</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Cancel commitment edit"
                      disabled={commitmentBusy}
                      onPress={() => {
                        setEditingId(null);
                        setEditDraft('');
                      }}
                      style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}
                    >
                      <Text style={{ color: COLORS.muted, fontWeight: '700', fontSize: 12 }}>Cancel</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={{ color: COLORS.fg, fontSize: 13 }}>{entry.content}</Text>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Edit commitment ${entry.id}`}
                      disabled={commitmentBusy}
                      onPress={() => {
                        setEditingId(entry.id);
                        setEditDraft(entry.content);
                      }}
                      style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}
                    >
                      <Text style={{ color: COLORS.primary, fontWeight: '700', fontSize: 12 }}>Edit</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete commitment ${entry.id}`}
                      disabled={commitmentBusy}
                      onPress={() => void onDeleteCommitment(entry.id)}
                      style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}
                    >
                      <Text style={{ color: COLORS.danger, fontWeight: '700', fontSize: 12 }}>Delete</Text>
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          ))}

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <TextInput
              accessibilityLabel="New commitment"
              value={commitmentDraft}
              onChangeText={setCommitmentDraft}
              editable={!commitmentBusy}
              placeholder="নতুন commitment লিখুন"
              placeholderTextColor={COLORS.muted}
              style={{
                flex: 1,
                borderWidth: 1,
                borderColor: COLORS.border,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: COLORS.fg,
                fontSize: 14,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add commitment"
              disabled={commitmentBusy}
              onPress={() => void onAddCommitment()}
              style={{
                backgroundColor: commitmentBusy ? COLORS.border : COLORS.ok,
                borderRadius: 10,
                paddingHorizontal: 16,
                justifyContent: 'center',
                opacity: commitmentBusy ? 0.6 : 1,
              }}
            >
              <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 13 }}>Add</Text>
            </Pressable>
          </View>
        </View>

        {/* Routines -------------------------------------------------------- */}
        <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name="repeat" size={16} color={COLORS.primary} />
            <Text style={{ color: COLORS.fg, fontSize: 15, fontWeight: '700', flex: 1 }}>Routines</Text>
            <Text style={{ color: COLORS.muted, fontSize: 12 }}>{`${routines.filter((entry) => entry.active).length} active`}</Text>
          </View>
          <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 4 }}>
            Proactive routine যোগ/বন্ধ/মুছুন — schedule আপনি যা লিখবেন তাই থাকবে।
          </Text>

          {routinesError ? (
            <Text accessibilityRole="alert" style={{ color: COLORS.danger, fontSize: 12, marginTop: 8 }}>
              {routinesError}
            </Text>
          ) : null}

          {routines.map((routine) => (
            <View key={routine.id} style={{ marginTop: 10, borderLeftWidth: 3, borderLeftColor: routine.active ? COLORS.primary : COLORS.border, paddingLeft: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: COLORS.fg, fontSize: 13, fontWeight: '600' }}>{routine.name}</Text>
                  <Text style={{ color: COLORS.muted, fontSize: 12 }}>
                    {`${jarvisRoutineKindLabel(routine.kind)} · ${routine.schedule ?? 'Schedule নেই'}`}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={`Toggle routine ${routine.id}`}
                  value={routine.active}
                  disabled={routineBusy}
                  onValueChange={(value) => void onToggleRoutine(routine.id, value)}
                  trackColor={{ false: COLORS.border, true: COLORS.primary }}
                  thumbColor={COLORS.fg}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete routine ${routine.id}`}
                disabled={routineBusy}
                onPress={() => void onDeleteRoutine(routine.id)}
                style={{
                  alignSelf: 'flex-start',
                  marginTop: 6,
                  borderWidth: 1,
                  borderColor: COLORS.border,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  opacity: routineBusy ? 0.6 : 1,
                }}
              >
                <Text style={{ color: COLORS.danger, fontWeight: '700', fontSize: 12 }}>Delete</Text>
              </Pressable>
            </View>
          ))}

          <TextInput
            accessibilityLabel="Routine name"
            value={routineName}
            onChangeText={setRoutineName}
            editable={!routineBusy}
            placeholder="Routine-এর নাম, যেমন: সকালের briefing"
            placeholderTextColor={COLORS.muted}
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 12,
            }}
          />
          <TextInput
            accessibilityLabel="Routine schedule"
            value={routineSchedule}
            onChangeText={setRoutineSchedule}
            editable={!routineBusy}
            placeholder="Schedule (optional, যেমন: daily 09:00)"
            placeholderTextColor={COLORS.muted}
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 8,
            }}
          />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {(['briefing', 'alert'] as JarvisRoutine['kind'][]).map((kind) => {
              const selected = routineKind === kind;
              return (
                <Pressable
                  key={kind}
                  accessibilityRole="button"
                  accessibilityLabel={`Routine kind ${kind}`}
                  disabled={routineBusy}
                  onPress={() => setRoutineKind(kind)}
                  style={{
                    borderWidth: 1,
                    borderColor: selected ? COLORS.primary : COLORS.border,
                    borderRadius: 999,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ color: selected ? COLORS.primary : COLORS.muted, fontWeight: '700', fontSize: 12 }}>
                    {jarvisRoutineKindLabel(kind)}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add routine"
              disabled={routineBusy}
              onPress={() => void onAddRoutine()}
              style={{
                backgroundColor: routineBusy ? COLORS.border : COLORS.primary,
                borderRadius: 10,
                paddingHorizontal: 16,
                justifyContent: 'center',
                opacity: routineBusy ? 0.6 : 1,
              }}
            >
              <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 13 }}>Add routine</Text>
            </Pressable>
          </View>
        </View>

        {/* Proactive alerts --------------------------------------------- */}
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

          {focusedAlert ? (
            <View
              accessibilityLabel="Focused Jarvis alert"
              style={{ marginTop: 10, borderWidth: 1, borderColor: COLORS.primary, borderRadius: 10, padding: 10 }}
            >
              <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: '700' }}>
                {`Notification alert · ${jarvisAlertKindLabel(focusedAlert.kind)}`}
              </Text>
              <Text style={{ color: COLORS.fg, fontSize: 13, marginTop: 4 }}>{jarvisAlertText(focusedAlert)}</Text>
            </View>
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

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <TextInput
              accessibilityLabel="Reminder message"
              value={reminderDraft}
              onChangeText={setReminderDraft}
              editable={!reminderBusy}
              placeholder="Reminder কী? যেমন: sponsor-কে জানানো"
              placeholderTextColor={COLORS.muted}
              style={{
                flex: 1,
                borderWidth: 1,
                borderColor: COLORS.border,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: COLORS.fg,
                fontSize: 14,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Set reminder"
              disabled={reminderBusy}
              onPress={() => void onSetReminder()}
              style={{
                backgroundColor: reminderBusy ? COLORS.border : COLORS.warn,
                borderRadius: 10,
                paddingHorizontal: 16,
                justifyContent: 'center',
                opacity: reminderBusy ? 0.6 : 1,
              }}
            >
              <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 13 }}>Set</Text>
            </Pressable>
          </View>
          {scheduledAlerts.length > 0 ? (
            <View style={{ marginTop: 12, gap: 6 }}>
              <Text style={{ color: COLORS.primary, fontSize: 13, fontWeight: '700' }}>Scheduled (সময় হলে দেখাবে)</Text>
              {scheduledAlerts.map((alert) => {
                const when = alert.notBefore ?? (typeof alert.payload.at === 'string' ? alert.payload.at : null);
                return (
                  <View key={alert.id} style={{ borderLeftWidth: 3, borderLeftColor: COLORS.primary, paddingLeft: 8 }}>
                    <Text style={{ color: COLORS.muted, fontSize: 12, fontWeight: '700' }}>{jarvisAlertKindLabel(alert.kind)}</Text>
                    <Text style={{ color: COLORS.fg, fontSize: 13 }}>
                      {when ? `${jarvisAlertText(alert)} — ${formatDeadline(when)}` : jarvisAlertText(alert)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Schedule reminder now"
              disabled={reminderBusy}
              onPress={() => {
                setReminderWhen('now');
                setReminderAt(null);
              }}
              style={{
                borderWidth: 1,
                borderColor: reminderWhen === 'now' ? COLORS.warn : COLORS.border,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: reminderWhen === 'now' ? COLORS.warn : COLORS.muted, fontWeight: '700', fontSize: 12 }}>এখনই</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Schedule reminder in one hour"
              disabled={reminderBusy}
              onPress={() => {
                setReminderWhen('hour');
                setReminderAt(inOneHourIso());
              }}
              style={{
                borderWidth: 1,
                borderColor: reminderWhen === 'hour' ? COLORS.warn : COLORS.border,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: reminderWhen === 'hour' ? COLORS.warn : COLORS.muted, fontWeight: '700', fontSize: 12 }}>+১ ঘণ্টা</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Schedule reminder tomorrow 9 AM"
              disabled={reminderBusy}
              onPress={() => {
                setReminderWhen('tomorrow');
                setReminderAt(tomorrowNineAmIso());
              }}
              style={{
                borderWidth: 1,
                borderColor: reminderWhen === 'tomorrow' ? COLORS.warn : COLORS.border,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: reminderWhen === 'tomorrow' ? COLORS.warn : COLORS.muted, fontWeight: '700', fontSize: 12 }}>কাল সকাল ৯টা</Text>
            </Pressable>
          </View>
          <Text style={{ color: COLORS.muted, fontSize: 11, marginTop: 6 }}>
            Set চাপলে রিমাইন্ডার queue-তে যোগ হবে ও এখানেই দেখা যাবে।
          </Text>

          <Text style={{ color: COLORS.fg, fontSize: 13, fontWeight: '700', marginTop: 14 }}>Deadline / Sponsor alert যোগ করুন</Text>
          <Text style={{ color: COLORS.muted, fontSize: 11, marginTop: 2 }}>
            আপনি যা লিখবেন ঠিক সেটাই queue হবে — Jarvis নিজে থেকে deadline বা sponsor activity বানাবে না।
          </Text>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manual alert kind deadline"
              disabled={manualBusy}
              onPress={() => setManualKind('deadline_soon')}
              style={{
                borderWidth: 1,
                borderColor: manualKind === 'deadline_soon' ? COLORS.warn : COLORS.border,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: manualKind === 'deadline_soon' ? COLORS.warn : COLORS.muted, fontWeight: '700', fontSize: 12 }}>
                Deadline
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manual alert kind sponsor"
              disabled={manualBusy}
              onPress={() => setManualKind('sponsor_reply_pending')}
              style={{
                borderWidth: 1,
                borderColor: manualKind === 'sponsor_reply_pending' ? COLORS.warn : COLORS.border,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: manualKind === 'sponsor_reply_pending' ? COLORS.warn : COLORS.muted, fontWeight: '700', fontSize: 12 }}>
                Sponsor reply
              </Text>
            </Pressable>
          </View>
          <TextInput
            accessibilityLabel="Alert title"
            value={manualTitle}
            onChangeText={setManualTitle}
            editable={!manualBusy}
            placeholder="Title, যেমন: Sponsor reply due"
            placeholderTextColor={COLORS.muted}
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 8,
            }}
          />
          <TextInput
            accessibilityLabel="Alert message"
            value={manualMessage}
            onChangeText={setManualMessage}
            editable={!manualBusy}
            placeholder="Message (optional)"
            placeholderTextColor={COLORS.muted}
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 8,
            }}
          />
          <TextInput
            accessibilityLabel="Alert date and time"
            value={manualAt}
            onChangeText={setManualAt}
            editable={!manualBusy}
            placeholder="তারিখ/সময় ISO — যেমন 2027-01-05T09:00:00Z"
            placeholderTextColor={COLORS.muted}
            autoCapitalize="none"
            style={{
              borderWidth: 1,
              borderColor: COLORS.border,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              color: COLORS.fg,
              fontSize: 14,
              marginTop: 8,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Queue manual alert"
            disabled={manualBusy}
            onPress={() => void onQueueAlert()}
            style={{
              alignSelf: 'flex-start',
              marginTop: 8,
              backgroundColor: manualBusy ? COLORS.border : COLORS.warn,
              borderRadius: 10,
              paddingHorizontal: 16,
              paddingVertical: 10,
              opacity: manualBusy ? 0.6 : 1,
            }}
          >
            <Text style={{ color: COLORS.primaryFg, fontWeight: '800', fontSize: 13 }}>Queue alert</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
