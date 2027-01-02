import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

let platformOS = 'android';
let currentGranted = true;
let askedGranted = true;
let permissionRequests = 0;
let tokenThrows = false;
let handlerResult: Record<string, unknown> | null = null;
const channelCalls: Array<{ id: string; config: Record<string, unknown> }> = [];
const scheduled: Array<{ identifier?: string; content: Record<string, unknown>; trigger: unknown }> = [];
const dismissed: string[] = [];
const tokenCalls: unknown[] = [];

const fakeNotifications = {
  AndroidImportance: { HIGH: 4 },
  setNotificationChannelAsync: async (id: string, config: Record<string, unknown>) => {
    channelCalls.push({ id, config });
  },
  setNotificationHandler: (handler: { handleNotification: () => Promise<Record<string, unknown>> }) => {
    void handler.handleNotification().then((result) => {
      handlerResult = result;
    });
  },
  getPermissionsAsync: async () => ({ granted: currentGranted }),
  requestPermissionsAsync: async () => {
    permissionRequests += 1;
    return { granted: askedGranted };
  },
  getExpoPushTokenAsync: async (options: unknown) => {
    tokenCalls.push(options);
    if (tokenThrows) throw new Error('EAS projectId not configured');
    return { data: 'ExponentPushToken[real]' };
  },
  scheduleNotificationAsync: async (input: { identifier?: string; content: Record<string, unknown>; trigger: unknown }) => {
    scheduled.push(input);
    return input.identifier ?? 'notification-id';
  },
  dismissNotificationAsync: async (id: string) => {
    dismissed.push(id);
  },
};

mock.module('expo-notifications', { namedExports: fakeNotifications });
const mockExpoConstants = {
  expoConfig: { extra: { eas: { projectId: 'test-project' } } },
  easConfig: {},
};
mock.module('expo-constants', {
  namedExports: { default: mockExpoConstants, ...mockExpoConstants },
});

mock.module('react-native', {
  namedExports: { Platform: { get OS() { return platformOS; } } },
});

const notificationsPromise = import('./jarvisNotifications');

async function reset() {
  platformOS = 'android';
  currentGranted = true;
  askedGranted = true;
  permissionRequests = 0;
  tokenThrows = false;
  handlerResult = null;
  channelCalls.length = 0;
  scheduled.length = 0;
  dismissed.length = 0;
  tokenCalls.length = 0;
  const mod = await notificationsPromise;
  mod.resetJarvisLocalNotificationCache();
}

test('ensureJarvisNotificationChannel configures the jarvis_alerts channel on Android only', async () => {
  const notifications = await notificationsPromise;
  await reset();
  await notifications.ensureJarvisNotificationChannel();
  assert.equal(channelCalls.length, 1);
  assert.equal(channelCalls[0].id, 'jarvis_alerts');
  assert.equal(channelCalls[0].config.importance, 4);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handlerResult?.shouldShowAlert, true);

  await reset();
  platformOS = 'ios';
  await notifications.ensureJarvisNotificationChannel();
  assert.equal(channelCalls.length, 0, 'iOS has no Android notification channel');
});

test('requestJarvisNotificationPermission honours existing grants and real consent', async () => {
  const notifications = await notificationsPromise;
  await reset();
  currentGranted = true;
  assert.equal(await notifications.requestJarvisNotificationPermission(), true);
  assert.equal(permissionRequests, 0, 'an existing grant must not reopen the prompt');

  await reset();
  currentGranted = false;
  askedGranted = true;
  assert.equal(await notifications.requestJarvisNotificationPermission(), true);
  assert.equal(permissionRequests, 1);

  await reset();
  currentGranted = false;
  askedGranted = false;
  assert.equal(await notifications.requestJarvisNotificationPermission(), false);
});

test('getExpoPushTokenIfConfigured passes the EAS projectId and fails closed', async () => {
  const notifications = await notificationsPromise;
  await reset();
  assert.equal(notifications.getJarvisEasProjectId(), 'test-project');
  assert.equal(await notifications.getExpoPushTokenIfConfigured(), 'ExponentPushToken[real]');
  assert.deepEqual(tokenCalls, [{ projectId: 'test-project' }]);
  tokenThrows = true;
  assert.equal(await notifications.getExpoPushTokenIfConfigured(), null);
});

test('showLocalJarvisAlert deduplicates by alert id and clears on dismiss', async () => {
  const notifications = await notificationsPromise;
  await reset();
  currentGranted = false;
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon', alertId: 'a1' });
  assert.equal(scheduled.length, 0, 'never prompt or schedule without a grant');
  assert.equal(permissionRequests, 0);

  currentGranted = true;
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon', alertId: 'a1' });
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon', alertId: 'a1' });
  assert.equal(scheduled.length, 1, 'the same alert id is never shown twice locally');
  assert.equal(scheduled[0].identifier, 'a1');
  assert.equal(scheduled[0].trigger, null);
  assert.equal(scheduled[0].content.title, 'Jarvis');
  assert.equal(scheduled[0].content.body, 'Deadline soon');
  assert.deepEqual(scheduled[0].content.data, { kind: 'deadline_soon', alertId: 'a1' });

  await notifications.clearJarvisLocalNotification('a1');
  assert.deepEqual(dismissed, ['a1']);
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon', alertId: 'a1' });
  assert.equal(scheduled.length, 2, 'clearing the alert allows a future local show');
});
