/**
 * Typed boundary for the optional Android-native offline Hey Badboy engine.
 * The native module owns microphone capture and must never upload audio.
 */
export type WakeWordState = 'stopped' | 'starting' | 'listening' | 'triggered' | 'error';
export interface WakeWordStatus {
  state: WakeWordState;
  enabled: boolean;
  modelLoaded: boolean;
  message?: string;
  /** True only after an explicit notification Mic Exit / Stop All. */
  userStoppedWake?: boolean;
  wakeWordRunning?: boolean;
  terminalRunning?: boolean;
}
export interface WakeWordEvent {
  phrase: 'hey-badboy';
  confidence: number;
  timestamp: number;
  /** Real measured speech onset from the native mic energy/voice-band gate. */
  speechOnset?: boolean;
  /** Measured mic energy (dB) when the native detector fired. */
  energyDb?: number;
}
type NativeWakeWordModule = {
  isSupported(): boolean;
  getStatus(): Promise<WakeWordStatus>;
  start(options?: { threshold?: number }): Promise<WakeWordStatus>;
  stop(): Promise<WakeWordStatus>;
  clearUserStoppedWake?(): Promise<WakeWordStatus>;
  setPlaybackActive?(active: boolean): void;
  setBargeInEnabled?(enabled: boolean): void;
};
type NativeWakeWordEventMap = {
  onWakeWordDetected(event: WakeWordEvent): void;
  onWakeWordStatus(status: WakeWordStatus): void;
};
type Subscription = { remove(): void };
type WakeWordBridgeDependencies = {
  platformOS: () => string;
  loadNativeModule: () => NativeWakeWordModule;
  ensureMicrophonePermission?: () => Promise<boolean>;
  ensureNotificationPermission?: () => Promise<boolean>;
  createEmitter: (native: NativeWakeWordModule) => {
    addListener(event: 'onWakeWordDetected' | 'onWakeWordStatus', listener: (value: never) => void): Subscription;
  };
};

/**
 * Injectable bridge factory: production uses Expo's native module, while tests
 * exercise the exact platform/validation/event code with a deterministic fake.
 */
export function createWakeWordBridge(dependencies: WakeWordBridgeDependencies) {
  const nativeModule = (): NativeWakeWordModule | null => {
    try {
      return dependencies.platformOS() === 'android' ? dependencies.loadNativeModule() : null;
    } catch {
      return null;
    }
  };

  const unavailableStatus = (message = 'Offline wake word is not installed in this app build.'): WakeWordStatus => ({
    state: 'stopped',
    enabled: false,
    modelLoaded: false,
    message,
  });

  const androidVersionUnsupportedStatus = (): WakeWordStatus =>
    unavailableStatus('Hey Badboy wake word requires Android 8 (API 26) or newer.');

  return {
    isOfflineWakeWordSupported(): boolean {
      return Boolean(nativeModule()?.isSupported?.());
    },

    async getOfflineWakeWordStatus(): Promise<WakeWordStatus> {
      const native = nativeModule();
      if (!native) return unavailableStatus();
      if (native.isSupported?.() === false) return androidVersionUnsupportedStatus();
      return native.getStatus();
    },

    async startOfflineWakeWord(threshold?: number): Promise<WakeWordStatus> {
      const native = nativeModule();
      if (!native) throw new Error('Offline Hey Badboy detection is unavailable in this app build.');
      if (native.isSupported?.() === false) throw new Error('Hey Badboy wake word requires Android 8 (API 26) or newer.');
      if (dependencies.ensureNotificationPermission && !(await dependencies.ensureNotificationPermission())) {
        throw new Error('Hey Badboy চালাতে notification permission প্রয়োজন। Android Settings থেকে Notifications Allow করুন।');
      }
      if (dependencies.ensureMicrophonePermission && !(await dependencies.ensureMicrophonePermission())) {
        throw new Error('Hey Badboy চালু করতে microphone permission প্রয়োজন।');
      }
      if (threshold !== undefined && (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1)) {
        throw new RangeError('Wake-word threshold must be between 0 and 1.');
      }
      return native.start(threshold === undefined ? undefined : { threshold });
    },

    async stopOfflineWakeWord(): Promise<WakeWordStatus> {
      const native = nativeModule();
      return native ? native.stop() : unavailableStatus();
    },

    /**
     * Clears the native notification Mic Exit latch without starting
     * capture. Only the explicit Settings toggle-on may call this; older
     * native builds without the method simply report false.
     */
    async clearOfflineWakeWordUserStop(): Promise<boolean> {
      const native = nativeModule();
      if (!native?.clearUserStoppedWake) return false;
      await native.clearUserStoppedWake();
      return true;
    },

    /**
     * Tells the native wake detector that Badboy TTS is playing so it ignores
     * its own echo until playback ends (plus its short re-arm cooldown).
     * Safe no-op on unsupported platforms, older native builds and tests.
     */
    setWakeWordPlaybackActive(active: boolean): void {
      try {
        const native = nativeModule();
        if (!native || native.isSupported?.() === false) return;
        native.setPlaybackActive?.(Boolean(active));
      } catch {
        // The wake-word module is optional; playback must never fail because of it.
      }
    },

    /**
     * Phase 3 barge-in: when enabled, the native detector keeps listening
     * during TTS playback so a wake phrase can interrupt it. Older native
     * builds without the method keep the old suppression behaviour.
     */
    setWakeWordBargeInEnabled(enabled: boolean): void {
      try {
        const native = nativeModule();
        if (!native || native.isSupported?.() === false) return;
        native.setBargeInEnabled?.(Boolean(enabled));
      } catch {
        // Optional module; never fail playback/settings because of it.
      }
    },

    subscribeToWakeWordStatus(listener: (status: WakeWordStatus) => void): Subscription {
      const native = nativeModule();
      if (!native) return { remove() {} };
      return dependencies.createEmitter(native).addListener(
        'onWakeWordStatus',
        listener as (value: never) => void,
      );
    },

    subscribeToWakeWord(listener: (event: WakeWordEvent) => void): Subscription {
      const native = nativeModule();
      if (!native) return { remove() {} };
      return dependencies.createEmitter(native).addListener(
        'onWakeWordDetected',
        ((event: WakeWordEvent) => {
          if (event.phrase === 'hey-badboy') listener(event);
        }) as (value: never) => void,
      );
    },
  };
}

export function getPlatformOS(
  loadReactNative: () => { Platform?: { OS?: string } } = () => require('react-native'),
): string {
  try {
    // Lazy loading keeps this typed boundary importable in the Node test runner.
    return loadReactNative()?.Platform?.OS ?? 'node';
  } catch {
    return 'node';
  }
}

export interface WakeWordPermissionsAndroid {
  PERMISSIONS: { RECORD_AUDIO: string; POST_NOTIFICATIONS?: string };
  RESULTS: { GRANTED: string };
  request: (permission: string, rationale: {
    title: string;
    message: string;
    buttonPositive: string;
    buttonNegative: string;
  }) => Promise<string>;
}

export async function requestWakeWordNotificationPermission(
  platformOS: string,
  platformVersion: unknown,
  permissionsAndroid: WakeWordPermissionsAndroid,
): Promise<boolean> {
  if (platformOS !== 'android') return false;
  const apiLevel = typeof platformVersion === 'number'
    ? platformVersion
    : Number.parseInt(String(platformVersion), 10);
  // POST_NOTIFICATIONS is a runtime permission from Android 13 (API 33).
  if (!Number.isFinite(apiLevel) || apiLevel < 33) return true;
  const permission = permissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  if (!permission) return false;
  const result = await permissionsAndroid.request(permission, {
    title: 'Badboy AI Notification Permission',
    message: 'Hey Badboy standby ও voice control notification দেখাতে notification permission প্রয়োজন।',
    buttonPositive: 'অনুমতি দিন',
    buttonNegative: 'এখন নয়',
  });
  return result === permissionsAndroid.RESULTS.GRANTED;
}

export async function requestWakeWordMicrophonePermission(
  platformOS: string,
  permissionsAndroid: WakeWordPermissionsAndroid,
): Promise<boolean> {
  if (platformOS !== 'android') return false;
  const result = await permissionsAndroid.request(permissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Hey Badboy Microphone Access',
    message: 'Offline wake-word detection চালাতে microphone permission প্রয়োজন। অডিও ফোনেই প্রক্রিয়া হয়।',
    buttonPositive: 'অনুমতি দিন',
    buttonNegative: 'এখন নয়',
  });
  return result === permissionsAndroid.RESULTS.GRANTED;
}

const bridge = createWakeWordBridge({
  platformOS: getPlatformOS,
  ensureNotificationPermission: async () => {
    const { PermissionsAndroid, Platform } = require('react-native');
    return requestWakeWordNotificationPermission(Platform.OS, Platform.Version, PermissionsAndroid);
  },
  ensureMicrophonePermission: async () => {
    const { PermissionsAndroid, Platform } = require('react-native');
    return requestWakeWordMicrophonePermission(Platform.OS, PermissionsAndroid);
  },
  loadNativeModule: () => require('expo-modules-core').requireNativeModule('BadboyWakeWord') as NativeWakeWordModule,
  createEmitter: (native) => {
    const { EventEmitter } = require('expo-modules-core');
    return new EventEmitter(native as never);
  },
});

export const isOfflineWakeWordSupported = bridge.isOfflineWakeWordSupported;
export const getOfflineWakeWordStatus = bridge.getOfflineWakeWordStatus;
export const startOfflineWakeWord = bridge.startOfflineWakeWord;
export const stopOfflineWakeWord = bridge.stopOfflineWakeWord;
export const clearOfflineWakeWordUserStop = bridge.clearOfflineWakeWordUserStop;
export const setWakeWordPlaybackActive = bridge.setWakeWordPlaybackActive;
export const setWakeWordBargeInEnabled = bridge.setWakeWordBargeInEnabled;
export const subscribeToWakeWordStatus = bridge.subscribeToWakeWordStatus;
export const subscribeToWakeWord = bridge.subscribeToWakeWord;
