import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';

import { useAssistant } from '@/context/AssistantContext';
import { useOwnerAuth } from '@/context/OwnerAuthContext';
import {
  deliverJarvisPendingAlerts,
  fetchPendingJarvisAlerts,
} from '@/lib/assistant/jarvisAlertDelivery';
import { clearJarvisLocalNotification, showLocalJarvisAlert } from '@/lib/assistant/jarvisNotifications';
import {
  jarvisAlertKindLabel,
  jarvisAlertText,
  jarvisClient,
  type JarvisPendingAlert,
} from '@/lib/assistant/jarvisMode';

const POLL_MS = 60_000;

/**
 * In-app proactive alert banner (Phase 2 follow-up).
 *
 * Mounted by the root layout above every screen, so a due Jarvis alert
 * surfaces on the Chat screen too — previously alerts were only visible
 * inside the Jarvis Mode screen. It polls the same owner-alert queue
 * (GET /jarvis/alerts/pending; reading delivers), respects Jarvis `off` and
 * `quiet` exactly like the Worker cron does, and never renders anything
 * when the queue is empty, the mode is silent, or the network fails.
 *
 * Tapping the banner opens the Jarvis Mode screen; the ✕ dismisses the
 * shown alert on the Worker (POST /jarvis/alerts/:id/dismiss).
 */
export default function JarvisAlertBanner() {
  const { ready, authenticated } = useOwnerAuth();
  const { settings } = useAssistant();
  const router = useRouter();
  const [alert, setAlert] = useState<JarvisPendingAlert | null>(null);

  useEffect(() => {
    if (!ready || !authenticated) return;
    let cancelled = false;

    const check = async () => {
      try {
        const state = await jarvisClient.getState();
        if (cancelled) return;
        if (state.mode === 'off' || state.mode === 'quiet') {
          setAlert(null);
          return;
        }
        const due = await fetchPendingJarvisAlerts();
        if (cancelled) return;
        setAlert((current) => due[0] ?? current);
        // Shared proactive speech gate: dedupes by alert id, respects the
        // quiet/off/recording/user-speaking guards and the resolved Jarvis
        // voice locale. The Jarvis Mode screen uses the same module, so an
        // alert delivered while both screens are mounted is spoken once.
        deliverJarvisPendingAlerts({
          alerts: due,
          mode: state.mode,
          settings,
        });
        // Local notification fallback only when the app is not in the
        // foreground; active sessions use the in-app banner instead.
        // Deduplicated by alert id and never prompts for permission here.
        if (AppState.currentState !== 'active') {
          for (const item of due.slice(0, 3)) {
            void showLocalJarvisAlert(jarvisAlertKindLabel(item.kind), jarvisAlertText(item), {
              kind: item.kind,
              alertId: item.id,
            }).catch(() => undefined);
          }
        }
      } catch {
        // Offline, signed out, or Worker unreachable: the banner stays hidden
        // instead of showing an error over whatever screen is open.
      }
    };

    void check();
    const onAppStateChange = (state: string) => {
      if (state === 'active') void check();
    };
    const subscription = AppState.addEventListener('change', onAppStateChange);
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void check();
    }, POLL_MS);
    return () => {
      cancelled = true;
      subscription.remove();
      clearInterval(timer);
    };
  }, [
    ready,
    authenticated,
    settings.voiceOutputEnabled,
    settings.jarvisSpeakAlerts,
    settings.jarvisVoiceLanguage,
    settings.voiceLanguage,
    settings.voiceIdentifier,
    settings.jarvisRecordingMode,
    settings.pronunciationDictionary,
  ]);

  const onDismiss = useCallback(() => {
    if (!alert) return;
    const alertId = alert.id;
    setAlert(null);
    void clearJarvisLocalNotification(alertId).catch(() => undefined);
    void jarvisClient.dismissAlert(alertId).catch(() => undefined);
  }, [alert]);

  if (!alert) return null;

  return (
    <View
      style={{
        backgroundColor: '#10233F',
        borderBottomColor: '#FFC857',
        borderBottomWidth: 2,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Feather name="bell" size={16} color="#FFC857" />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open Jarvis alerts"
        onPress={() => router.push('/jarvis-mode')}
        style={{ flex: 1 }}
      >
        <Text style={{ color: '#FFC857', fontSize: 11, fontWeight: '700' }}>{jarvisAlertKindLabel(alert.kind)}</Text>
        <Text style={{ color: '#E7F1FF', fontSize: 13 }} numberOfLines={2}>
          {jarvisAlertText(alert)}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss Jarvis banner alert"
        onPress={onDismiss}
        hitSlop={10}
        style={{ padding: 4 }}
      >
        <Feather name="x" size={16} color="#8FA6C4" />
      </Pressable>
    </View>
  );
}
