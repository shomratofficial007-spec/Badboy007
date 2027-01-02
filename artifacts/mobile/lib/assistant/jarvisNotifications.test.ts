import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';

let platformOS = 'android';
let currentGranted = true;
let askedGranted = true;
let permissionRequests = 0;
let tokenThrows = false;
let handlerResult: Record<string, unknown> | null = null;
const channelCalls: Array<{ id: string; config: Record<string, unknown> }> = [];
const scheduled: Array<{ content: Record<string, unknown>; trigger: unknown }> = [];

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
  getExpoPushTokenAsync: async () => {
    if (tokenThrows) throw new Error('EAS projectId not configured');
    return { data: 'ExponentPushToken[real]' };
  },
  scheduleNotificationAsync: async (input: { content: Record<string, unknown>; trigger: unknown }) => {
    scheduled.push(input);
    return 'notification-id';
  },
};

// The production module keeps expo-notifications optional. In this unit test,
// resolve that specifier to a local in-memory shim so real helper branches can
// be exercised without adding a dependency to package.json.
(globalThis as any).__jarvisFakeNotifications = fakeNotifications;
const shimSource = `
const m = globalThis.__jarvisFakeNotifications;
export const AndroidImportance = m.AndroidImportance;
export const setNotificationChannelAsync = (...args) => m.setNotificationChannelAsync(...args);
export const setNotificationHandler = (...args) => m.setNotificationHandler(...args);
export const getPermissionsAsync = (...args) => m.getPermissionsAsync(...args);
export const requestPermissionsAsync = (...args) => m.requestPermissionsAsync(...args);
export const getExpoPushTokenAsync = (...args) => m.getExpoPushTokenAsync(...args);
export const scheduleNotificationAsync = (...args) => m.scheduleNotificationAsync(...args);
`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'expo-notifications') {
      return {
        url: `data:text/javascript;charset=utf-8,${encodeURIComponent(shimSource)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

mock.module('react-native', {
  namedExports: { Platform: { get OS() { return platformOS; } } },
});

const notificationsPromise = import('./jarvisNotifications');

function reset() {
  platformOS = 'android';
  currentGranted = true;
  askedGranted = true;
  permissionRequests = 0;
  tokenThrows = false;
  handlerResult = null;
  channelCalls.length = 0;
  scheduled.length = 0;
}

test('ensureJarvisNotificationChannel configures the jarvis_alerts channel on Android only', async () => {
  const notifications = await notificationsPromise;
  reset();
  await notifications.ensureJarvisNotificationChannel();
  assert.equal(channelCalls.length, 1);
  assert.equal(channelCalls[0].id, 'jarvis_alerts');
  assert.equal(channelCalls[0].config.importance, 4);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handlerResult?.shouldShowAlert, true);

  reset();
  platformOS = 'ios';
  await notifications.ensureJarvisNotificationChannel();
  assert.equal(channelCalls.length, 0, 'iOS has no Android notification channel');
});

test('requestJarvisNotificationPermission honours existing grants and real consent', async () => {
  const notifications = await notificationsPromise;
  reset();
  currentGranted = true;
  assert.equal(await notifications.requestJarvisNotificationPermission(), true);
  assert.equal(permissionRequests, 0, 'an existing grant must not reopen the prompt');

  reset();
  currentGranted = false;
  askedGranted = true;
  assert.equal(await notifications.requestJarvisNotificationPermission(), true);
  assert.equal(permissionRequests, 1);

  reset();
  currentGranted = false;
  askedGranted = false;
  assert.equal(await notifications.requestJarvisNotificationPermission(), false);
});

test('getExpoPushTokenIfConfigured returns the real token or null when EAS is unconfigured', async () => {
  const notifications = await notificationsPromise;
  reset();
  assert.equal(await notifications.getExpoPushTokenIfConfigured(), 'ExponentPushToken[real]');
  tokenThrows = true;
  assert.equal(await notifications.getExpoPushTokenIfConfigured(), null);
});

test('showLocalJarvisAlert only schedules when permission is already granted', async () => {
  const notifications = await notificationsPromise;
  reset();
  currentGranted = false;
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon' });
  assert.equal(scheduled.length, 0, 'never prompt or schedule without a grant');
  assert.equal(permissionRequests, 0);

  currentGranted = true;
  await notifications.showLocalJarvisAlert('Jarvis', 'Deadline soon', { kind: 'deadline_soon' });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].trigger, null);
  assert.equal(scheduled[0].content.title, 'Jarvis');
  assert.equal(scheduled[0].content.body, 'Deadline soon');
  assert.deepEqual(scheduled[0].content.data, { kind: 'deadline_soon' });
});
