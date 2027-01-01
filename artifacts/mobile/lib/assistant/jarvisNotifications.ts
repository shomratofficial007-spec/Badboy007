/**
 * Phase 2 local / Expo notification helpers for Jarvis alerts.
 *
 * True remote push requires Owner-configured EAS projectId + FCM/APNs and
 * server env EXPO_PUSH_ENABLED (+ optional EXPO_ACCESS_TOKEN). When those are
 * missing, the app still fetches pending alerts on foreground and can show a
 * local notification via expo-notifications.
 */
import { Platform } from 'react-native';

const CHANNEL_ID = 'jarvis_alerts';

interface PermissionResponse {
  granted: boolean;
}

interface ExpoPushTokenResponse {
  data: string;
}

/** Minimal surface used from expo-notifications; the package stays optional. */
interface NotificationsModule {
  AndroidImportance: { HIGH: number | string };
  setNotificationChannelAsync(id: string, config: Record<string, unknown>): Promise<unknown>;
  setNotificationHandler(handler: { handleNotification: () => Promise<Record<string, unknown>> }): void;
  getPermissionsAsync(): Promise<PermissionResponse>;
  requestPermissionsAsync(): Promise<PermissionResponse>;
  getExpoPushTokenAsync(): Promise<ExpoPushTokenResponse>;
  scheduleNotificationAsync(input: { content: Record<string, unknown>; trigger: null }): Promise<unknown>;
}

let Notifications: NotificationsModule | null = null;

async function loadNotifications(): Promise<NotificationsModule | null> {
  if (Notifications) return Notifications;
  try {
    const specifier = 'expo-notifications';
    Notifications = (await import(specifier)) as unknown as NotificationsModule;
    return Notifications;
  } catch {
    return null;
  }
}

export async function ensureJarvisNotificationChannel(): Promise<void> {
  const mod = await loadNotifications();
  if (!mod) return;
  if (Platform.OS === 'android') {
    await mod.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Jarvis alerts',
      importance: mod.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#4F46E5',
    });
  }
  mod.setNotificationHandler({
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
  const mod = await loadNotifications();
  if (!mod) return false;
  const current = await mod.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await mod.requestPermissionsAsync();
  return Boolean(asked.granted);
}

export async function getExpoPushTokenIfConfigured(): Promise<string | null> {
  const mod = await loadNotifications();
  if (!mod) return null;
  try {
    const token = await mod.getExpoPushTokenAsync();
    return token?.data ?? null;
  } catch {
    return null;
  }
}

export async function showLocalJarvisAlert(title: string, body: string, data?: Record<string, unknown>): Promise<void> {
  const mod = await loadNotifications();
  if (!mod) return;
  const current = await mod.getPermissionsAsync();
  if (!current.granted) return;
  await ensureJarvisNotificationChannel();
  await mod.scheduleNotificationAsync({
    content: {
      title,
      body,
      data: data ?? {},
      sound: true,
    },
    trigger: null,
  });
}
