/**
 * Phase 2 — real Expo push + local notification helpers for Jarvis alerts.
 *
 * True remote push requires Owner-configured EAS projectId, FCM/APNs
 * credentials and Worker env EXPO_PUSH_ENABLED=true (+ optional
 * EXPO_ACCESS_TOKEN). When those are missing, the app still fetches pending
 * alerts on foreground and shows the in-app JarvisAlertBanner and, when
 * permission is already granted, a deduplicated local notification.
 */
import * as Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export const JARVIS_NOTIFICATION_CHANNEL_ID = 'jarvis_alerts';

const shownLocalAlertIds = new Set<string>();

export function getJarvisEasProjectId(): string | null {
  const mod = Constants as unknown as {
    default?: { expoConfig?: { extra?: { eas?: { projectId?: string } } }; easConfig?: { projectId?: string } };
    expoConfig?: { extra?: { eas?: { projectId?: string } } };
    easConfig?: { projectId?: string };
  };
  const expoConfig = mod.default?.expoConfig ?? mod.expoConfig;
  const easConfig = mod.default?.easConfig ?? mod.easConfig;
  const projectId = expoConfig?.extra?.eas?.projectId ?? easConfig?.projectId;
  return typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null;
}

export async function ensureJarvisNotificationChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(JARVIS_NOTIFICATION_CHANNEL_ID, {
      name: 'Jarvis alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#4F46E5',
    });
  }
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function requestJarvisNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) {
    await ensureJarvisNotificationChannel();
    return true;
  }
  const asked = await Notifications.requestPermissionsAsync();
  if (!asked.granted) return false;
  await ensureJarvisNotificationChannel();
  return true;
}

export async function getExpoPushTokenIfConfigured(): Promise<string | null> {
  const projectId = getJarvisEasProjectId();
  if (!projectId) return null;
  try {
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token?.data ?? null;
  } catch {
    return null;
  }
}

export async function showLocalJarvisAlert(
  title: string,
  body: string,
  data?: Record<string, unknown>,
): Promise<void> {
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted) return;
  const alertId = typeof data?.alertId === 'string' ? data.alertId : null;
  if (alertId && shownLocalAlertIds.has(alertId)) return;
  await ensureJarvisNotificationChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: alertId ?? undefined,
    content: {
      title,
      body,
      data: data ?? {},
      sound: true,
    },
    trigger: null,
  });
  if (alertId) shownLocalAlertIds.add(alertId);
}

export async function clearJarvisLocalNotification(alertId: string): Promise<void> {
  shownLocalAlertIds.delete(alertId);
  try {
    await Notifications.dismissNotificationAsync(alertId);
  } catch {
    // Already dismissed or never shown: no-op.
  }
}

export function resetJarvisLocalNotificationCache(): void {
  shownLocalAlertIds.clear();
}
