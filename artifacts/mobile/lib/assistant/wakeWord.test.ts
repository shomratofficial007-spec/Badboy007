import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import type { WakeWordEvent, WakeWordStatus } from './wakeWord';

const stopped: WakeWordStatus = { state: 'stopped', enabled: false, modelLoaded: false };
const listening: WakeWordStatus = { state: 'listening', enabled: true, modelLoaded: true };
const detected: WakeWordEvent = { phrase: 'hey-badboy', confidence: 0.94, timestamp: 1234 };

const mockPlatform = { OS: 'node' };
const productionNative = {
  isSupported: () => true,
  getStatus: async () => listening,
  start: async () => listening,
  stop: async () => stopped,
};
const emitterCalls: Array<{ event: string; listener: (value: never) => void; removed: boolean }> = [];
class FakeEventEmitter {
  addListener(event: string, listener: (value: never) => void) {
    const entry = { event, listener, removed: false };
    emitterCalls.push(entry);
    return { remove: () => { entry.removed = true; } };
  }
}

let wakeWord: typeof import('./wakeWord');
let createWakeWordBridge: typeof import('./wakeWord').createWakeWordBridge;
let getOfflineWakeWordStatus: typeof import('./wakeWord').getOfflineWakeWordStatus;
let isOfflineWakeWordSupported: typeof import('./wakeWord').isOfflineWakeWordSupported;
let startOfflineWakeWord: typeof import('./wakeWord').startOfflineWakeWord;
let stopOfflineWakeWord: typeof import('./wakeWord').stopOfflineWakeWord;
let setWakeWordPlaybackActive: typeof import('./wakeWord').setWakeWordPlaybackActive;
let setWakeWordBargeInEnabled: typeof import('./wakeWord').setWakeWordBargeInEnabled;
let subscribeToWakeWord: typeof import('./wakeWord').subscribeToWakeWord;
let getPlatformOS: typeof import('./wakeWord').getPlatformOS;
let requestWakeWordMicrophonePermission: typeof import('./wakeWord').requestWakeWordMicrophonePermission;
let requestWakeWordNotificationPermission: typeof import('./wakeWord').requestWakeWordNotificationPermission;

before(async () => {
  mock.module('react-native', { namedExports: {
    Platform: mockPlatform,
    PermissionsAndroid: {
      PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO', POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' },
      RESULTS: { GRANTED: 'granted' },
      request: async () => 'granted',
    },
  } });
  mock.module('expo-modules-core', {
    namedExports: {
      requireNativeModule: (name: string) => {
        assert.equal(name, 'BadboyWakeWord');
        return productionNative;
      },
      EventEmitter: FakeEventEmitter,
    },
  });
  wakeWord = await import('./wakeWord');
  createWakeWordBridge = wakeWord.createWakeWordBridge;
  getOfflineWakeWordStatus = wakeWord.getOfflineWakeWordStatus;
  isOfflineWakeWordSupported = wakeWord.isOfflineWakeWordSupported;
  startOfflineWakeWord = wakeWord.startOfflineWakeWord;
  stopOfflineWakeWord = wakeWord.stopOfflineWakeWord;
  setWakeWordPlaybackActive = wakeWord.setWakeWordPlaybackActive;
  setWakeWordBargeInEnabled = wakeWord.setWakeWordBargeInEnabled;
  subscribeToWakeWord = wakeWord.subscribeToWakeWord;
  getPlatformOS = wakeWord.getPlatformOS;
  requestWakeWordMicrophonePermission = wakeWord.requestWakeWordMicrophonePermission;
  requestWakeWordNotificationPermission = wakeWord.requestWakeWordNotificationPermission;
});

after(() => {
  mock.reset();
});

function harness(platformOS = 'android', available = true, microphoneGranted = true, notificationGranted = true, supported = true) {
  const calls: Array<{ method: string; value?: unknown }> = [];
  const listeners = new Map<string, (value: never) => void>();
  let removed = false;
  const native = {
    isSupported: () => { calls.push({ method: 'isSupported' }); return supported; },
    getStatus: async () => { calls.push({ method: 'getStatus' }); return listening; },
    start: async (options?: { threshold?: number }) => { calls.push({ method: 'start', value: options }); return listening; },
    stop: async () => { calls.push({ method: 'stop' }); return stopped; },
    clearUserStoppedWake: async () => { calls.push({ method: 'clearUserStoppedWake' }); return listening; },
    setPlaybackActive: (active: boolean) => { calls.push({ method: 'setPlaybackActive', value: active }); },
    setBargeInEnabled: (enabled: boolean) => { calls.push({ method: 'setBargeInEnabled', value: enabled }); },
  };
  const bridge = createWakeWordBridge({
    platformOS: () => platformOS,
    ensureNotificationPermission: async () => {
      calls.push({ method: 'ensureNotificationPermission' });
      return notificationGranted;
    },
    ensureMicrophonePermission: async () => {
      calls.push({ method: 'ensureMicrophonePermission' });
      return microphoneGranted;
    },
    loadNativeModule: () => {
      calls.push({ method: 'loadNativeModule' });
      if (!available) throw new Error('native module missing');
      return native;
    },
    createEmitter: () => ({
      addListener: (event, listener) => {
        listeners.set(event, listener);
        calls.push({ method: 'addListener', value: event });
        return { remove: () => { removed = true; } };
      },
    }),
  });
  return { bridge, calls, listeners, wasRemoved: () => removed };
}

test('wake-word start requests microphone permission before native capture', async () => {
  const denied = harness('android', true, false);
  await assert.rejects(denied.bridge.startOfflineWakeWord(), /microphone permission/);
  assert.equal(denied.calls.some((call) => call.method === 'start'), false);
  assert.ok(denied.calls.some((call) => call.method === 'ensureMicrophonePermission'));

  const granted = harness('android', true, true);
  const status = await granted.bridge.startOfflineWakeWord(0.7);
  assert.equal(status.state, 'listening');
  assert.deepEqual(granted.calls.find((call) => call.method === 'start')?.value, { threshold: 0.7 });
});

test('clearOfflineWakeWordUserStop clears the Mic Exit latch via native without starting capture', async () => {
  const { bridge, calls } = harness('android', true, true);
  assert.equal(await bridge.clearOfflineWakeWordUserStop(), true);
  assert.equal(calls.some((call) => call.method === 'clearUserStoppedWake'), true);
  assert.equal(calls.some((call) => call.method === 'start'), false);
});

test('clearOfflineWakeWordUserStop fails closed on unsupported platforms and missing native builds', async () => {
  assert.equal(await harness('ios').bridge.clearOfflineWakeWordUserStop(), false);
  assert.equal(await harness('android', false).bridge.clearOfflineWakeWordUserStop(), false);
});

test('unsupported platform returns safe status and no-op subscription', async () => {
  const { bridge } = harness('ios');
  assert.equal(bridge.isOfflineWakeWordSupported(), false);
  assert.deepEqual(await bridge.getOfflineWakeWordStatus(), {
    ...stopped,
    message: 'Offline wake word is not installed in this app build.',
  });
  assert.deepEqual(await bridge.stopOfflineWakeWord(), {
    ...stopped,
    message: 'Offline wake word is not installed in this app build.',
  });
  let called = false;
  const subscription = bridge.subscribeToWakeWordStatus(() => { called = true; });
  subscription.remove();
  assert.equal(called, false);
  await assert.rejects(bridge.startOfflineWakeWord(), /unavailable in this app build/);
});

test('missing native module fails closed without throwing from support/status/stop checks', async () => {
  const { bridge } = harness('android', false);
  assert.equal(bridge.isOfflineWakeWordSupported(), false);
  assert.equal((await bridge.getOfflineWakeWordStatus()).enabled, false);
  assert.equal((await bridge.stopOfflineWakeWord()).state, 'stopped');
  await assert.rejects(bridge.startOfflineWakeWord(), /unavailable in this app build/);
});

test('an Android build below API 26 reports a clear unsupported reason instead of failing silently', async () => {
  const { bridge, calls } = harness('android', true, true, true, false);
  assert.equal(bridge.isOfflineWakeWordSupported(), false);
  assert.deepEqual(await bridge.getOfflineWakeWordStatus(), {
    ...stopped,
    message: 'Hey Badboy wake word requires Android 8 (API 26) or newer.',
  });
  await assert.rejects(bridge.startOfflineWakeWord(), /requires Android 8 \(API 26\) or newer/);
  assert.equal(calls.some((call) => call.method === 'start'), false);
  assert.equal(calls.some((call) => call.method === 'ensureMicrophonePermission'), false);
});

test('native support, status, start defaults and explicit threshold are forwarded', async () => {
  const { bridge, calls } = harness();
  assert.equal(bridge.isOfflineWakeWordSupported(), true);
  assert.deepEqual(await bridge.getOfflineWakeWordStatus(), listening);
  assert.deepEqual(await bridge.startOfflineWakeWord(), listening);
  assert.deepEqual(await bridge.startOfflineWakeWord(0.72), listening);
  assert.deepEqual(calls.filter((call) => call.method === 'start').map((call) => call.value), [undefined, { threshold: 0.72 }]);
  assert.deepEqual(await bridge.stopOfflineWakeWord(), stopped);
});

test('threshold rejects zero, one, out-of-range and non-finite values before native start', async () => {
  const { bridge, calls } = harness();
  for (const threshold of [0, 1, -0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(bridge.startOfflineWakeWord(threshold), RangeError);
  }
  assert.equal(calls.some((call) => call.method === 'start'), false);
});

test('native status subscription forwards events and exposes cleanup', () => {
  const { bridge, listeners, wasRemoved } = harness();
  let received: WakeWordStatus | undefined;
  const subscription = bridge.subscribeToWakeWordStatus((status) => { received = status; });
  listeners.get('onWakeWordStatus')?.(listening as never);
  assert.deepEqual(received, listening);
  subscription.remove();
  assert.equal(wasRemoved(), true);
});

test('wake event subscription accepts only the exact Hey Badboy phrase', () => {
  const { bridge, listeners } = harness();
  const received: WakeWordEvent[] = [];
  bridge.subscribeToWakeWord((event) => received.push(event));
  const listener = listeners.get('onWakeWordDetected');
  listener?.({ ...detected, phrase: 'other' } as never);
  listener?.(detected as never);
  assert.deepEqual(received, [detected]);
});

test('production exports remain safe when the native module is absent in a headless runtime', async () => {
  assert.equal(isOfflineWakeWordSupported(), false);
  assert.equal((await getOfflineWakeWordStatus()).enabled, false);
  assert.equal((await stopOfflineWakeWord()).state, 'stopped');
  await assert.rejects(startOfflineWakeWord(), /unavailable in this app build/);
  let called = false;
  const subscription = subscribeToWakeWord(() => { called = true; });
  subscription.remove();
  assert.equal(called, false);
});

test('production wake-word exports exercise the native module bridge when Expo is available', async () => {
  Object.defineProperty(mockPlatform, 'OS', {
    configurable: true,
    get: () => { throw new Error('Platform lookup unavailable'); },
  });
  assert.equal(isOfflineWakeWordSupported(), false);
  Object.defineProperty(mockPlatform, 'OS', {
    configurable: true,
    writable: true,
    value: 'android',
  });
  emitterCalls.length = 0;
  assert.equal(isOfflineWakeWordSupported(), true);
  assert.deepEqual(await getOfflineWakeWordStatus(), listening);
  assert.deepEqual(await startOfflineWakeWord(), listening);
  assert.deepEqual(await stopOfflineWakeWord(), stopped);

  let statusReceived: WakeWordStatus | undefined;
  const statusSubscription = wakeWord.subscribeToWakeWordStatus((status) => {
    statusReceived = status;
  });
  emitterCalls[0]?.listener(listening as never);
  assert.deepEqual(statusReceived, listening);
  statusSubscription.remove();

  const events: WakeWordEvent[] = [];
  const eventSubscription = subscribeToWakeWord((event) => events.push(event));
  emitterCalls[1]?.listener({ ...detected, phrase: 'not-hey-badboy' } as never);
  emitterCalls[1]?.listener(detected as never);
  assert.deepEqual(events, [detected]);
  eventSubscription.remove();
  assert.deepEqual(emitterCalls.map((entry) => entry.removed), [true, true]);
  mockPlatform.OS = 'node';
});


test('platform lookup covers a resolved React Native platform, missing OS and loader failure', () => {
  assert.equal(getPlatformOS(() => ({ Platform: { OS: 'android' } })), 'android');
  assert.equal(getPlatformOS(() => ({ Platform: {} })), 'node');
  assert.equal(getPlatformOS(() => { throw new Error('React Native unavailable'); }), 'node');
});

test('microphone permission helper refuses non-Android and checks exact granted result', async () => {
  let requests = 0;
  const permissions = {
    PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO' },
    RESULTS: { GRANTED: 'granted' },
    request: async (permission: string, rationale: { title: string }) => {
      requests += 1;
      assert.equal(permission, 'android.permission.RECORD_AUDIO');
      assert.equal(rationale.title, 'Hey Badboy Microphone Access');
      return 'granted';
    },
  };
  assert.equal(await requestWakeWordMicrophonePermission('ios', permissions), false);
  assert.equal(requests, 0);
  assert.equal(await requestWakeWordMicrophonePermission('android', permissions), true);
  assert.equal(requests, 1);
  assert.equal(await requestWakeWordMicrophonePermission('android', {
    ...permissions,
    request: async () => 'denied',
  }), false);
});

test('wake-word start requires Android 13+ notification permission before microphone capture', async () => {
  const denied = harness('android', true, true, false);
  await assert.rejects(denied.bridge.startOfflineWakeWord(), /notification permission/);
  assert.equal(denied.calls.some((call) => call.method === 'start'), false);
  assert.ok(denied.calls.some((call) => call.method === 'ensureNotificationPermission'));
});

test('notification permission is requested only on Android 13+ and uses the exact permission', async () => {
  let requested: string | undefined;
  const permissions = {
    PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO', POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' },
    RESULTS: { GRANTED: 'granted' },
    request: async (permission: string) => { requested = permission; return 'granted'; },
  };
  assert.equal(await requestWakeWordNotificationPermission('android', 32, permissions), true);
  assert.equal(requested, undefined);
  assert.equal(await requestWakeWordNotificationPermission('android', 33, permissions), true);
  assert.equal(requested, 'android.permission.POST_NOTIFICATIONS');
  assert.equal(await requestWakeWordNotificationPermission('android', 33, { ...permissions, request: async () => 'denied' }), false);
  assert.equal(await requestWakeWordNotificationPermission('ios', 17, permissions), false);
});

test('playback activity is forwarded to the native wake detector when supported', () => {
  const { bridge, calls } = harness();
  bridge.setWakeWordPlaybackActive(true);
  bridge.setWakeWordPlaybackActive(false);
  assert.deepEqual(
    calls.filter((call) => call.method === 'setPlaybackActive').map((call) => call.value),
    [true, false],
  );
});

test('playback activity is a safe no-op when the native wake module is unavailable, unsupported or fails', () => {
  // Unsupported platform (iOS): no native module is loaded.
  const ios = harness('ios');
  ios.bridge.setWakeWordPlaybackActive(true);
  assert.equal(ios.calls.some((call) => call.method === 'setPlaybackActive'), false);

  // Missing native module: loadNativeModule throws, must be swallowed.
  const missing = harness('android', false);
  assert.doesNotThrow(() => missing.bridge.setWakeWordPlaybackActive(true));
  assert.equal(missing.calls.some((call) => call.method === 'setPlaybackActive'), false);

  // Android build below API 26 reports unsupported.
  const unsupported = harness('android', true, true, true, false);
  assert.doesNotThrow(() => unsupported.bridge.setWakeWordPlaybackActive(true));
  assert.equal(unsupported.calls.some((call) => call.method === 'setPlaybackActive'), false);

  // Native method throwing must not break JS speech playback.
  const throwing = createWakeWordBridge({
    platformOS: () => 'android',
    loadNativeModule: () => ({
      isSupported: () => true,
      getStatus: async () => listening,
      start: async () => listening,
      stop: async () => stopped,
      setPlaybackActive: () => { throw new Error('native failure'); },
    }),
    createEmitter: () => ({ addListener: () => ({ remove: () => {} }) }),
  });
  assert.doesNotThrow(() => throwing.setWakeWordPlaybackActive(true));

  // Older native builds without the method remain compatible.
  const legacy = createWakeWordBridge({
    platformOS: () => 'android',
    loadNativeModule: () => ({
      isSupported: () => true,
      getStatus: async () => listening,
      start: async () => listening,
      stop: async () => stopped,
    }),
    createEmitter: () => ({ addListener: () => ({ remove: () => {} }) }),
  });
  assert.doesNotThrow(() => legacy.setWakeWordPlaybackActive(true));
});

test('production playback suppression export stays safe when the native module is absent', () => {
  assert.doesNotThrow(() => setWakeWordPlaybackActive(true));
  assert.doesNotThrow(() => setWakeWordPlaybackActive(false));
});

test('barge-in setting is forwarded to the native wake detector when supported', () => {
  const { bridge, calls } = harness();
  bridge.setWakeWordBargeInEnabled(true);
  bridge.setWakeWordBargeInEnabled(false);
  assert.deepEqual(
    calls.filter((call) => call.method === 'setBargeInEnabled').map((call) => call.value),
    [true, false],
  );
});

test('barge-in setting is a safe no-op when the native wake module is unavailable, unsupported, legacy or fails', () => {
  const ios = harness('ios');
  ios.bridge.setWakeWordBargeInEnabled(true);
  assert.equal(ios.calls.some((call) => call.method === 'setBargeInEnabled'), false);

  const missing = harness('android', false);
  assert.doesNotThrow(() => missing.bridge.setWakeWordBargeInEnabled(true));
  assert.equal(missing.calls.some((call) => call.method === 'setBargeInEnabled'), false);

  const unsupported = harness('android', true, true, true, false);
  assert.doesNotThrow(() => unsupported.bridge.setWakeWordBargeInEnabled(true));
  assert.equal(unsupported.calls.some((call) => call.method === 'setBargeInEnabled'), false);

  const throwing = createWakeWordBridge({
    platformOS: () => 'android',
    loadNativeModule: () => ({
      isSupported: () => true,
      getStatus: async () => listening,
      start: async () => listening,
      stop: async () => stopped,
      setBargeInEnabled: () => { throw new Error('native failure'); },
    }),
    createEmitter: () => ({ addListener: () => ({ remove: () => {} }) }),
  });
  assert.doesNotThrow(() => throwing.setWakeWordBargeInEnabled(true));

  const legacy = createWakeWordBridge({
    platformOS: () => 'android',
    loadNativeModule: () => ({
      isSupported: () => true,
      getStatus: async () => listening,
      start: async () => listening,
      stop: async () => stopped,
    }),
    createEmitter: () => ({ addListener: () => ({ remove: () => {} }) }),
  });
  assert.doesNotThrow(() => legacy.setWakeWordBargeInEnabled(true));
});

test('production barge-in export stays safe when the native module is absent', () => {
  assert.doesNotThrow(() => setWakeWordBargeInEnabled(true));
  assert.doesNotThrow(() => setWakeWordBargeInEnabled(false));
});
