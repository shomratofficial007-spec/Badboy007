/**
 * Phase 2 — permission-gated Expo push token registration.
 *
 * The Worker route only stores a token after the phone explicitly grants
 * notification permission and obtains a real Expo push token. When the
 * optional expo-notifications module or EAS push credentials are unavailable,
 * this returns false and the app keeps using GET /jarvis/alerts/pending.
 */
import { registerJarvisPushToken } from './jarvisPushClient';

export interface JarvisPushRegistrationDeps {
  requestPermission: () => Promise<boolean>;
  getToken: () => Promise<string | null>;
  register: (token: string, platform: string) => Promise<boolean>;
}

export async function registerJarvisPushAfterPermission(
  platform: string,
  deps?: Partial<JarvisPushRegistrationDeps>,
): Promise<boolean> {
  const requestPermission =
    deps?.requestPermission ??
    (async () => {
      const notifications = await import('./jarvisNotifications');
      if (!notifications.getJarvisEasProjectId()) return false;
      return notifications.requestJarvisNotificationPermission();
    });

  const granted = await requestPermission();
  if (!granted) return false;

  const getToken =
    deps?.getToken ??
    (async () => {
      const notifications = await import('./jarvisNotifications');
      await notifications.ensureJarvisNotificationChannel();
      return notifications.getExpoPushTokenIfConfigured();
    });

  const token = await getToken();
  if (!token || !token.trim()) return false;

  const register = deps?.register ?? registerJarvisPushToken;
  try {
    return await register(token.trim(), platform);
  } catch {
    return false;
  }
}
