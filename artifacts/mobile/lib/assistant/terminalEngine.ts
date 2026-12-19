/**
 * Typed boundary for the optional Android-native terminal engine.
 * The Kotlin foreground service (reused Hey Badboy service) owns the
 * background lifecycle and notification; the embedded Node.js project
 * serves the loopback-only http://127.0.0.1:3000/run endpoint.
 * Every native lookup fails closed to "unavailable" so older builds and
 * web keep working exactly as before.
 */
export interface TerminalCombinedStatus {
  wakeWordRunning: boolean;
  terminalRunning: boolean;
  state: string;
  /** True only after an explicit notification Mic Exit / Stop All. */
  userStoppedWake?: boolean;
}

export interface TerminalControlPayload {
  action: 'start' | 'stop';
  token?: string;
}

type NativeTerminalModule = {
  isSupported?: () => boolean;
  getCombinedStatus?: () => Promise<TerminalCombinedStatus>;
  startTerminal?: () => Promise<TerminalCombinedStatus>;
  stopTerminal?: () => Promise<TerminalCombinedStatus>;
  getTerminalToken?: () => string | null;
  getTotalRamBytes?: () => number | null;
  openBatteryOptimizationSettings?: () => Promise<boolean>;
};

type NodeRunner = {
  start: (scriptFileName: string, options?: { redirectOutputToLogcat?: boolean }) => void;
  channel: {
    addListener: (event: string, callback: (...args: any[]) => void) => void;
    post: (event: string, ...message: any[]) => void;
    send: (...message: any[]) => void;
  };
};

type Subscription = { remove(): void };

export const TERMINAL_HTTP_BASE_URL = 'http://127.0.0.1:3000';
export const TERMINAL_NODE_SCRIPT = 'badboy-terminal.js';
export const TERMINAL_CONTROL_EVENT = 'terminal-control';
export const TERMINAL_LOG_EVENT = 'terminal-log';
export const TERMINAL_READY_EVENT = 'terminal-ready';

export interface TerminalEngineBridgeDependencies {
  platformOS: () => string;
  loadNativeModule: () => NativeTerminalModule;
  loadNodeRunner: () => NodeRunner | null;
}

const stoppedStatus = (): TerminalCombinedStatus => ({
  wakeWordRunning: false,
  terminalRunning: false,
  state: 'stopped',
});

export function createTerminalEngineBridge(dependencies: TerminalEngineBridgeDependencies) {
  const nativeModule = (): NativeTerminalModule | null => {
    try {
      return dependencies.platformOS() === 'android' ? dependencies.loadNativeModule() : null;
    } catch {
      return null;
    }
  };

  const nodeRunner = (): NodeRunner | null => {
    try {
      return dependencies.platformOS() === 'android' ? dependencies.loadNodeRunner() : null;
    } catch {
      return null;
    }
  };

  let nodeStarted = false;

  return {
    isNodeAvailable(): boolean {
      return nodeRunner() !== null;
    },

    getTotalRamBytes(): number | null {
      const native = nativeModule();
      const value = native?.getTotalRamBytes?.();
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
    },

    async getStatus(): Promise<TerminalCombinedStatus> {
      const native = nativeModule();
      if (!native?.getCombinedStatus) return stoppedStatus();
      return native.getCombinedStatus();
    },

    async startEngine(): Promise<TerminalCombinedStatus> {
      const runner = nodeRunner();
      if (!runner) {
        throw new Error('এই app build-এ native terminal engine নেই।');
      }
      const native = nativeModule();
      // Foreground service first: it must be started from a visible Activity.
      const status = native?.startTerminal
        ? await native.startTerminal()
        : { ...stoppedStatus(), terminalRunning: true, state: 'starting' };
      if (!nodeStarted) {
        // Never mirror embedded Node stdout/stderr into logcat: command output
        // may contain secrets. Live output still reaches the UI over the
        // rn-bridge terminal-log channel.
        runner.start(TERMINAL_NODE_SCRIPT, { redirectOutputToLogcat: false });
        nodeStarted = true;
      }
      const token = native?.getTerminalToken?.() ?? undefined;
      const payload: TerminalControlPayload = { action: 'start', token };
      runner.channel.post(TERMINAL_CONTROL_EVENT, payload);
      return status;
    },

    async stopEngine(): Promise<TerminalCombinedStatus> {
      const runner = nodeRunner();
      if (runner && nodeStarted) {
        const payload: TerminalControlPayload = { action: 'stop' };
        runner.channel.post(TERMINAL_CONTROL_EVENT, payload);
      }
      const native = nativeModule();
      return native?.stopTerminal ? native.stopTerminal() : stoppedStatus();
    },

    getLocalToken(): string | null {
      return nativeModule()?.getTerminalToken?.() ?? null;
    },

    async openBatteryOptimizationSettings(): Promise<boolean> {
      const native = nativeModule();
      if (!native?.openBatteryOptimizationSettings) return false;
      return native.openBatteryOptimizationSettings();
    },

    subscribeToLogs(listener: (text: string) => void): Subscription {
      const runner = nodeRunner();
      if (!runner) return { remove() {} };
      const handler = (...args: any[]) => {
        const text = args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ');
        if (text.trim()) listener(text);
      };
      runner.channel.addListener(TERMINAL_LOG_EVENT, handler);
      return {
        remove() {
          const removable = runner.channel as { removeListener?: NodeRunner['channel']['addListener'] };
          removable.removeListener?.(TERMINAL_LOG_EVENT, handler);
        },
      };
    },

    subscribeToTerminalStatus(listener: (status: TerminalCombinedStatus) => void): Subscription {
      const native = nativeModule();
      if (!native) return { remove() {} };
      const { EventEmitter } = require('expo-modules-core');
      const emitter = new EventEmitter(native as never);
      const handler = (data: { wakeWordRunning?: unknown; terminalRunning?: unknown; state?: unknown; userStoppedWake?: unknown }) => {
        listener({
          wakeWordRunning: Boolean(data.wakeWordRunning),
          terminalRunning: Boolean(data.terminalRunning),
          state: typeof data.state === 'string' ? data.state : 'stopped',
          userStoppedWake: Boolean(data.userStoppedWake),
        });
      };
      emitter.addListener('onTerminalStatus', handler as never);
      return {
        remove() {
          (emitter as { removeListener?: (event: string, listener: unknown) => void }).removeListener?.(
            'onTerminalStatus',
            handler as never,
          );
        },
      };
    },
  };
}

const bridge = createTerminalEngineBridge({
  platformOS: () => {
    try {
      const { Platform } = require('react-native');
      return Platform?.OS ?? 'node';
    } catch {
      return 'node';
    }
  },
  loadNativeModule: () => require('expo-modules-core').requireNativeModule('BadboyWakeWord') as NativeTerminalModule,
  loadNodeRunner: () => {
    try {
      const mod = require('nodejs-mobile-react-native');
      return (mod?.default ?? mod) as NodeRunner;
    } catch {
      return null;
    }
  },
});

export const isTerminalNodeAvailable = bridge.isNodeAvailable;
export const getTerminalEngineStatus = bridge.getStatus;
export const startTerminalEngine = bridge.startEngine;
export const stopTerminalEngine = bridge.stopEngine;
export const subscribeToTerminalLogs = bridge.subscribeToLogs;
export const subscribeToTerminalStatus = bridge.subscribeToTerminalStatus;
export const getTerminalTotalRamBytes = bridge.getTotalRamBytes;
export const openTerminalBatteryOptimizationSettings = bridge.openBatteryOptimizationSettings;
export const getTerminalLocalToken = bridge.getLocalToken;
