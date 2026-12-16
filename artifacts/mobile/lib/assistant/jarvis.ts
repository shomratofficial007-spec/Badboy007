import { Platform } from 'react-native';
import { normalizeVisibleScreenText } from './screenContextCore';
import {
  clampMonitoringDurationMin,
  clampMonitoringIntervalSec,
  type ScreenMonitoringCapture,
  type ScreenMonitoringStatus,
} from './screenMonitoringCore';

type NativeJarvisModule = {
  canDrawOverlays(): boolean;
  openOverlayPermissionSettings(): Promise<boolean>;
  startFloatingAssistant(): Promise<boolean>;
  ensureFloatingAssistant(): Promise<boolean>;
  showFloatingAssistant(): Promise<boolean>;
  stopFloatingAssistant(): Promise<boolean>;
  hideFloatingAssistant(): Promise<boolean>;
  setFloatingAssistantStatus(status: string): Promise<boolean>;
  addListener(eventName: 'onFloatingAssistantStopRequested', listener: () => void): { remove(): void };
  isAccessibilityEnabled(): boolean;
  openAccessibilitySettings(): Promise<boolean>;
  readVisibleScreenText(): Promise<string>;
  startScreenMonitoring(intervalSec: number, durationMin: number): Promise<boolean>;
  stopScreenMonitoring(): Promise<boolean>;
  getScreenMonitoringStatus(): ScreenMonitoringStatus;
  readScreenMonitoringCaptures(): Promise<ScreenMonitoringCapture[]>;
  clearScreenMonitoringCaptures(): Promise<boolean>;
};

function nativeModule(): NativeJarvisModule {
  if (Platform.OS !== 'android') throw new Error('Jarvis native controls are available on Android only.');
  // Lazy load keeps web builds and Node unit tests independent of Expo native runtime.
  return require('expo-modules-core').requireNativeModule('BadboyJarvis') as NativeJarvisModule;
}

export function canDrawFloatingAssistant(): boolean {
  try {
    return Platform.OS === 'android' && nativeModule().canDrawOverlays();
  } catch {
    return false;
  }
}

export async function openFloatingAssistantPermissionSettings(): Promise<void> {
  const opened = await nativeModule().openOverlayPermissionSettings();
  if (!opened) throw new Error('Android overlay permission settings could not be opened.');
}

export async function startFloatingAssistant(): Promise<void> {
  if (!canDrawFloatingAssistant()) {
    throw new Error('প্রথমে Android Settings থেকে Display over other apps permission দিন।');
  }
  const started = await nativeModule().startFloatingAssistant();
  if (!started) throw new Error('Android could not start the Jarvis floating assistant service.');
}

/** Restore the compact widget after a wake-word activation without restarting its running service. */
export async function showFloatingAssistant(): Promise<void> {
  if (!canDrawFloatingAssistant()) {
    throw new Error('প্রথমে Android Settings থেকে Display over other apps permission দিন।');
  }
  const shown = await nativeModule().showFloatingAssistant();
  if (!shown) throw new Error('Android could not restore the Jarvis floating assistant widget.');
}

/** Restore the service without overriding a user's explicit hide-widget choice. */
export async function ensureFloatingAssistant(): Promise<void> {
  if (!canDrawFloatingAssistant()) return;
  const started = await nativeModule().ensureFloatingAssistant();
  if (!started) throw new Error('Android could not restore the Jarvis floating assistant service.');
}

export async function stopFloatingAssistant(): Promise<void> {
  if (Platform.OS === 'android') await nativeModule().stopFloatingAssistant();
}

/** Hide only the overlay view; the foreground service and active voice session keep running. */
export async function hideFloatingAssistant(): Promise<void> {
  if (Platform.OS === 'android') await nativeModule().hideFloatingAssistant();
}

export async function setFloatingAssistantStatus(status: string): Promise<void> {
  if (Platform.OS === 'android') await nativeModule().setFloatingAssistantStatus(status.slice(0, 120));
}

export function subscribeToFloatingAssistantStop(listener: () => void): { remove(): void } {
  if (Platform.OS !== 'android') return { remove: () => undefined };
  return nativeModule().addListener('onFloatingAssistantStopRequested', listener);
}

export function isScreenAwarenessEnabled(): boolean {
  try {
    return Platform.OS === 'android' && nativeModule().isAccessibilityEnabled();
  } catch {
    return false;
  }
}

export async function openScreenAwarenessSettings(): Promise<void> {
  const opened = await nativeModule().openAccessibilitySettings();
  if (!opened) throw new Error('Android Accessibility settings could not be opened.');
}

export async function readVisibleScreenText(): Promise<string> {
  const raw = await nativeModule().readVisibleScreenText();
  const normalized = normalizeVisibleScreenText(raw);
  if (!normalized) throw new Error('এই স্ক্রিনে পড়ার মতো কোনো লেখা পাওয়া যায়নি।');
  return normalized;
}

/**
 * Starts an opt-in monitoring session. Requires the Screen Awareness
 * Accessibility permission (checked natively); inputs are clamped to the
 * same safe bounds the native policy enforces.
 */
export async function startScreenMonitoring(intervalSec: number, durationMin: number): Promise<void> {
  if (!isScreenAwarenessEnabled()) {
    throw new Error('Screen Monitoring-এর জন্য Android Accessibility settings থেকে “Badboy Screen Reader” চালু করুন।');
  }
  const started = await nativeModule().startScreenMonitoring(
    clampMonitoringIntervalSec(intervalSec),
    clampMonitoringDurationMin(durationMin),
  );
  if (!started) throw new Error('Screen Monitoring শুরু করা যায়নি।');
}

export async function stopScreenMonitoring(): Promise<void> {
  if (Platform.OS === 'android') await nativeModule().stopScreenMonitoring();
}

export function getScreenMonitoringStatus(): ScreenMonitoringStatus {
  try {
    if (Platform.OS !== 'android') {
      return { active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 };
    }
    const status = nativeModule().getScreenMonitoringStatus();
    return {
      active: Boolean(status?.active),
      intervalSec: clampMonitoringIntervalSec(Number(status?.intervalSec) || 60),
      endsAtMs: Number(status?.endsAtMs) || 0,
      remainingMs: Math.max(0, Number(status?.remainingMs) || 0),
      captureCount: Math.max(0, Number(status?.captureCount) || 0),
    };
  } catch {
    return { active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 };
  }
}

export async function readScreenMonitoringCaptures(): Promise<ScreenMonitoringCapture[]> {
  if (Platform.OS !== 'android') return [];
  const raw = await nativeModule().readScreenMonitoringCaptures();
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => ({
      capturedAtMs: Number(entry?.capturedAtMs) || 0,
      text: normalizeVisibleScreenText(`${entry?.text ?? ''}`),
    }))
    .filter((entry) => entry.text.length > 0);
}

export async function clearScreenMonitoringCaptures(): Promise<void> {
  if (Platform.OS === 'android') await nativeModule().clearScreenMonitoringCaptures();
}
