/**
 * Phase 2 — Expo push token registration against Worker.
 * Separate module so jarvisMode.ts stays smaller for API updates.
 */
import { requestOwnerJson } from './ownerJsonRequest';

export async function registerJarvisPushToken(token: string, platform: string): Promise<boolean> {
  try {
    await requestOwnerJson<{ registered: boolean }>('/api/jarvis/push-token', {
      method: 'POST',
      body: JSON.stringify({ token, platform }),
    });
    return true;
  } catch {
    return false;
  }
}
