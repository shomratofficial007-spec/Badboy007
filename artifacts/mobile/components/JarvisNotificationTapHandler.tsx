import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';

import { useOwnerAuth } from '@/context/OwnerAuthContext';

/** Handles cold-start, background and foreground Jarvis notification taps. */
export default function JarvisNotificationTapHandler() {
  const { authenticated } = useOwnerAuth();
  const router = useRouter();
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!authenticated || !lastResponse) return;
    const data = lastResponse.notification.request.content.data as Record<string, unknown> | undefined;
    const alertId = typeof data?.alertId === 'string' ? data.alertId : undefined;
    router.push((alertId ? { pathname: '/jarvis-mode', params: { alertId } } : '/jarvis-mode') as never);
  }, [authenticated, lastResponse, router]);

  return null;
}
