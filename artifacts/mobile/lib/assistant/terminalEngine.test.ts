import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createTerminalEngineBridge } from './terminalEngine';

function fakeBridge(options: { android?: boolean; nodeAvailable?: boolean } = {}) {
  const calls: string[] = [];
  const posted: Array<{ event: string; payload: unknown }> = [];
  const listeners = new Map<string, (...args: any[]) => void>();
  const startOptions: Array<Record<string, unknown> | undefined> = [];
  const bridge = createTerminalEngineBridge({
    platformOS: () => (options.android === false ? 'web' : 'android'),
    loadNativeModule: () => ({
      getCombinedStatus: async () => { calls.push('combined'); return { wakeWordRunning: true, terminalRunning: false, state: 'listening' }; },
      startTerminal: async () => { calls.push('native-start'); return { wakeWordRunning: false, terminalRunning: true, state: 'starting' }; },
      stopTerminal: async () => { calls.push('native-stop'); return { wakeWordRunning: false, terminalRunning: false, state: 'stopped' }; },
      getTerminalToken: () => 'test-token',
      getTotalRamBytes: () => 4 * 1024 * 1024 * 1024,
    }),
    loadNodeRunner: () => (options.nodeAvailable === false ? null : {
      start: (script: string, startOpts?: Record<string, unknown>) => {
        calls.push(`node-start:${script}`);
        startOptions.push(startOpts);
      },
      channel: {
        addListener: (event: string, callback: (...args: any[]) => void) => { listeners.set(event, callback); },
        post: (event: string, payload: unknown) => { posted.push({ event, payload }); },
        send: () => undefined,
      },
    } as never),
  });
  return { bridge, calls, posted, listeners, startOptions };
}

test('startEngine starts the foreground service before the Node runtime and passes the token', async () => {
  const { bridge, calls, posted, startOptions } = fakeBridge();
  const status = await bridge.startEngine();
  assert.equal(status.terminalRunning, true);
  assert.deepEqual(calls, ['native-start', 'node-start:badboy-terminal.js']);
  assert.deepEqual(startOptions, [{ redirectOutputToLogcat: false }]);
  assert.deepEqual(posted, [
    { event: 'terminal-control', payload: { action: 'start', token: 'test-token' } },
  ]);
  assert.equal(bridge.getTotalRamBytes(), 4 * 1024 * 1024 * 1024);
});

test('missing Node library fails closed without touching the native service', async () => {
  const { bridge, calls } = fakeBridge({ nodeAvailable: false });
  await assert.rejects(() => bridge.startEngine(), /native terminal engine নেই/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await bridge.stopEngine(), { wakeWordRunning: false, terminalRunning: false, state: 'stopped' });
});

test('log subscription forwards node log events', async () => {
  const { bridge, listeners } = fakeBridge();
  const seen: string[] = [];
  bridge.subscribeToLogs((text) => seen.push(text));
  listeners.get('terminal-log')?.('hello log');
  assert.deepEqual(seen, ['hello log']);
});

test('web platform never loads native modules', async () => {
  const { bridge } = fakeBridge({ android: false });
  assert.equal(bridge.isNodeAvailable(), false);
  assert.equal(bridge.getTotalRamBytes(), null);
  assert.deepEqual(await bridge.getStatus(), { wakeWordRunning: false, terminalRunning: false, state: 'stopped' });
});
