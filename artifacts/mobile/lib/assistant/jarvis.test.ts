import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

let platformOS = 'android';
let nativeCalls: string[] = [];
let overlayPermission = true;
let overlaySettingsOpened = true;
let overlayStarted = true;
let screenAwarenessEnabled = true;
let accessibilitySettingsOpened = true;
let screenText = '  Dashboard  \nDashboard\nAccount status  ';
let receivedFloatingStatus = '';
let nativeModuleAvailable = true;
let monitoringStarted = true;
let monitoringStatusValue: unknown = { active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 };
let monitoringCapturesValue: unknown = [];

const nativeModule = {
  canDrawOverlays: () => { nativeCalls.push('canDrawOverlays'); return overlayPermission; },
  openOverlayPermissionSettings: async () => { nativeCalls.push('openOverlayPermissionSettings'); return overlaySettingsOpened; },
  startFloatingAssistant: async () => { nativeCalls.push('startFloatingAssistant'); return overlayStarted; },
  ensureFloatingAssistant: async () => true,
  showFloatingAssistant: async () => { nativeCalls.push('showFloatingAssistant'); return true; },
  stopFloatingAssistant: async () => { nativeCalls.push('stopFloatingAssistant'); return true; },
  hideFloatingAssistant: async () => true,
  setFloatingAssistantStatus: async (status: string) => { receivedFloatingStatus = status; return true; },
  addListener: () => ({ remove() {} }),
  isAccessibilityEnabled: () => { nativeCalls.push('isAccessibilityEnabled'); return screenAwarenessEnabled; },
  openAccessibilitySettings: async () => { nativeCalls.push('openAccessibilitySettings'); return accessibilitySettingsOpened; },
  readVisibleScreenText: async () => { nativeCalls.push('readVisibleScreenText'); return screenText; },
  startScreenMonitoring: async (intervalSec: number, durationMin: number) => {
    nativeCalls.push(`startScreenMonitoring:${intervalSec}:${durationMin}`);
    return monitoringStarted;
  },
  stopScreenMonitoring: async () => { nativeCalls.push('stopScreenMonitoring'); return true; },
  getScreenMonitoringStatus: () => monitoringStatusValue,
  readScreenMonitoringCaptures: async () => monitoringCapturesValue,
  clearScreenMonitoringCaptures: async () => { nativeCalls.push('clearScreenMonitoringCaptures'); return true; },
};

mock.module('react-native', {
  namedExports: { Platform: { get OS() { return platformOS; } } },
});
mock.module('expo-modules-core', {
  namedExports: {
    requireNativeModule: (name: string) => {
      if (!nativeModuleAvailable) throw new Error('Native module unavailable');
      if (name !== 'BadboyJarvis') throw new Error('Unexpected native module');
      return nativeModule;
    },
  },
});

const jarvisPromise = import('./jarvis');

test('floating assistant permission checks are Android-only and fail closed when native access is unavailable', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  overlayPermission = true;
  nativeModuleAvailable = true;
  assert.equal(jarvis.canDrawFloatingAssistant(), true);

  overlayPermission = false;
  assert.equal(jarvis.canDrawFloatingAssistant(), false);

  platformOS = 'ios';
  assert.equal(jarvis.canDrawFloatingAssistant(), false);
  platformOS = 'android';
  nativeModuleAvailable = false;
  assert.equal(jarvis.canDrawFloatingAssistant(), false);
  nativeModuleAvailable = true;
});

test('overlay permission settings report failure and start requires granted permission', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  overlaySettingsOpened = false;
  await assert.rejects(jarvis.openFloatingAssistantPermissionSettings(), /permission settings could not be opened/);
  overlaySettingsOpened = true;
  await jarvis.openFloatingAssistantPermissionSettings();

  overlayPermission = false;
  await assert.rejects(jarvis.startFloatingAssistant(), /Display over other apps permission/);
  overlayPermission = true;
  overlayStarted = false;
  await assert.rejects(jarvis.startFloatingAssistant(), /could not start/);
  overlayStarted = true;
  await jarvis.startFloatingAssistant();
});

test('wake-word widget restore uses the running native service and requires overlay permission', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  nativeModuleAvailable = true;
  overlayPermission = false;
  await assert.rejects(jarvis.showFloatingAssistant(), /Display over other apps permission/);
  overlayPermission = true;
  nativeCalls = [];
  await jarvis.showFloatingAssistant();
  assert.deepEqual(nativeCalls, ['canDrawOverlays', 'showFloatingAssistant']);
});

test('floating assistant preserves the full offline standby notification message', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  nativeModuleAvailable = true;
  receivedFloatingStatus = '';
  const status = 'Badboy AI Offline — আবার সক্রিয় করতে বলুন, ‘Hey Badboy’।';
  await jarvis.setFloatingAssistantStatus(status);
  assert.equal(receivedFloatingStatus, status);
});

test('stopFloatingAssistant calls native stop only on Android', async () => {
  const jarvis = await jarvisPromise;
  nativeCalls = [];
  platformOS = 'ios';
  await jarvis.stopFloatingAssistant();
  assert.deepEqual(nativeCalls, []);
  platformOS = 'android';
  await jarvis.stopFloatingAssistant();
  assert.deepEqual(nativeCalls, ['stopFloatingAssistant']);
});

test('screen awareness status and settings reflect native permission state', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  nativeModuleAvailable = true;
  screenAwarenessEnabled = true;
  assert.equal(jarvis.isScreenAwarenessEnabled(), true);
  screenAwarenessEnabled = false;
  assert.equal(jarvis.isScreenAwarenessEnabled(), false);
  platformOS = 'ios';
  assert.equal(jarvis.isScreenAwarenessEnabled(), false);
  platformOS = 'android';
  nativeModuleAvailable = false;
  assert.equal(jarvis.isScreenAwarenessEnabled(), false);
  nativeModuleAvailable = true;

  accessibilitySettingsOpened = false;
  await assert.rejects(jarvis.openScreenAwarenessSettings(), /Accessibility settings could not be opened/);
  accessibilitySettingsOpened = true;
  await jarvis.openScreenAwarenessSettings();
});

test('screen monitoring requires accessibility, clamps inputs, and reads status/captures safely', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  nativeModuleAvailable = true;

  screenAwarenessEnabled = false;
  await assert.rejects(jarvis.startScreenMonitoring(60, 5), /Accessibility settings/);
  screenAwarenessEnabled = true;

  nativeCalls = [];
  monitoringStarted = true;
  await jarvis.startScreenMonitoring(9999, 0);
  assert.deepEqual(nativeCalls.filter((call) => call.startsWith('startScreenMonitoring')), ['startScreenMonitoring:600:1']);

  monitoringStarted = false;
  await assert.rejects(jarvis.startScreenMonitoring(60, 5), /শুরু করা যায়নি/);
  monitoringStarted = true;

  monitoringStatusValue = { active: true, intervalSec: 120, endsAtMs: 123, remainingMs: 4567, captureCount: 3 };
  assert.deepEqual(jarvis.getScreenMonitoringStatus(), {
    active: true, intervalSec: 120, endsAtMs: 123, remainingMs: 4567, captureCount: 3,
  });

  monitoringCapturesValue = [
    { capturedAtMs: 1000, text: '  Hello\nHello\nWorld ' },
    { capturedAtMs: 2000, text: '   ' },
    null,
  ];
  assert.deepEqual(await jarvis.readScreenMonitoringCaptures(), [{ capturedAtMs: 1000, text: 'Hello\nWorld' }]);

  monitoringCapturesValue = 'not-an-array';
  assert.deepEqual(await jarvis.readScreenMonitoringCaptures(), []);

  nativeModuleAvailable = false;
  assert.equal(jarvis.getScreenMonitoringStatus().active, false);
  nativeModuleAvailable = true;
});

test('readVisibleScreenText normalizes the returned screen context and rejects empty text', async () => {
  const jarvis = await jarvisPromise;
  platformOS = 'android';
  screenText = '  Dashboard  \nDashboard\nAccount status  ';
  assert.equal(await jarvis.readVisibleScreenText(), 'Dashboard\nAccount status');
  screenText = '  \n  ';
  await assert.rejects(jarvis.readVisibleScreenText(), /পড়ার মতো কোনো লেখা পাওয়া যায়নি/);
});
