import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWakeWordLifecycle } from './wakeWordLifecycle';

const listening = { state: 'listening' };
const stopped = { state: 'stopped' };

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function harness() {
  const calls: string[] = [];
  let voiceSessionActive = false;
  const lifecycle = createWakeWordLifecycle({
    start: async () => {
      calls.push('native:start');
      return listening;
    },
    stop: async () => {
      calls.push('native:stop');
      return stopped;
    },
    isVoiceSessionActive: () => voiceSessionActive,
  });
  return {
    calls,
    lifecycle,
    setVoiceSessionActive(value: boolean) {
      voiceSessionActive = value;
    },
  };
}

test('effect restart waits for a pending permission request and only starts the new generation', async () => {
  const { calls, lifecycle } = harness();
  const permission = deferred<boolean>();
  const gen1 = lifecycle.activate();

  const first = lifecycle.start(gen1, async () => {
    calls.push('permission:1:begin');
    const granted = await permission.promise;
    calls.push('permission:1:end');
    return granted;
  });
  await flushMicrotasks();
  assert.deepEqual(calls, ['permission:1:begin']);

  const cleanup1 = lifecycle.cleanup(gen1);
  const gen2 = lifecycle.activate();
  const second = lifecycle.start(gen2, async () => {
    calls.push('permission:2');
    return true;
  });

  permission.resolve(true);
  assert.deepEqual(await first, { status: 'skipped', reason: 'stale' });
  await cleanup1;
  assert.deepEqual(await second, { status: 'started', value: listening });

  assert.deepEqual(calls, [
    'permission:1:begin',
    'permission:1:end',
    'native:stop',
    'permission:2',
    'native:start',
  ]);
});

test('a stale permission rejection cannot fail or stop the newer generation', async () => {
  const { calls, lifecycle } = harness();
  const permission = deferred<boolean>();
  const gen1 = lifecycle.activate();

  const first = lifecycle.start(gen1, async () => {
    calls.push('permission:1:begin');
    try {
      await permission.promise;
    } catch (cause) {
      calls.push('permission:1:rejected');
      throw cause;
    }
    return true;
  });
  await flushMicrotasks();
  assert.deepEqual(calls, ['permission:1:begin']);

  const cleanup1 = lifecycle.cleanup(gen1);
  const gen2 = lifecycle.activate();
  const second = lifecycle.start(gen2, async () => {
    calls.push('permission:2');
    return true;
  });

  permission.reject(new Error('permission request failed'));
  assert.deepEqual(await first, { status: 'skipped', reason: 'stale' });
  await cleanup1;
  assert.deepEqual(await second, { status: 'started', value: listening });
  assert.deepEqual(calls, ['permission:1:begin', 'permission:1:rejected', 'native:stop', 'permission:2', 'native:start']);
});

test('effect restart while Voice Mode is active never starts the wake listener', async () => {
  const { calls, lifecycle, setVoiceSessionActive } = harness();
  setVoiceSessionActive(true);

  const gen1 = lifecycle.activate();
  assert.deepEqual(await lifecycle.start(gen1, async () => {
    calls.push('permission:1');
    return true;
  }), { status: 'skipped', reason: 'voice-session' });

  await lifecycle.cleanup(gen1);
  const gen2 = lifecycle.activate();
  assert.deepEqual(await lifecycle.start(gen2, async () => {
    calls.push('permission:2');
    return true;
  }), { status: 'skipped', reason: 'voice-session' });
  assert.equal(calls.includes('native:start'), false);
  assert.equal(calls.includes('permission:1'), false);
  assert.equal(calls.includes('permission:2'), false);

  // Once Voice Mode ends, the same generation is allowed to start again.
  setVoiceSessionActive(false);
  assert.deepEqual(await lifecycle.start(gen2, async () => true), {
    status: 'started',
    value: listening,
  });
  assert.deepEqual(calls, ['native:stop', 'native:start']);
});

test('cleanup invalidates a pending permission prompt so it cannot open the microphone', async () => {
  const { calls, lifecycle } = harness();
  const permission = deferred<boolean>();
  const gen = lifecycle.activate();

  const pending = lifecycle.start(gen, async () => {
    calls.push('permission:begin');
    const granted = await permission.promise;
    calls.push('permission:end');
    return granted;
  });
  await flushMicrotasks();
  assert.deepEqual(calls, ['permission:begin']);

  const cleanup = lifecycle.cleanup(gen);
  permission.resolve(true);

  assert.deepEqual(await pending, { status: 'skipped', reason: 'stale' });
  await cleanup;
  assert.deepEqual(calls, ['permission:begin', 'permission:end', 'native:stop']);
});

test('a voice session that starts during the permission prompt suppresses the native start', async () => {
  const { calls, lifecycle, setVoiceSessionActive } = harness();
  const permission = deferred<boolean>();
  const gen = lifecycle.activate();

  const pending = lifecycle.start(gen, async () => {
    calls.push('permission:begin');
    const granted = await permission.promise;
    calls.push('permission:end');
    return granted;
  });
  await flushMicrotasks();
  setVoiceSessionActive(true);
  permission.resolve(true);

  assert.deepEqual(await pending, { status: 'skipped', reason: 'voice-session' });
  assert.deepEqual(calls, ['permission:begin', 'permission:end']);
});

test('a cleanup stop waits for an in-flight native start and runs afterwards', async () => {
  const calls: string[] = [];
  const nativeStart = deferred<typeof listening>();
  const lifecycle = createWakeWordLifecycle({
    start: async () => {
      calls.push('start:begin');
      const status = await nativeStart.promise;
      calls.push('start:end');
      return status;
    },
    stop: async () => {
      calls.push('stop');
      return stopped;
    },
    isVoiceSessionActive: () => false,
  });
  const gen = lifecycle.activate();
  const first = lifecycle.start(gen, async () => true);
  await flushMicrotasks();
  assert.deepEqual(calls, ['start:begin']);

  const cleanup = lifecycle.cleanup(gen);
  await flushMicrotasks();
  assert.deepEqual(calls, ['start:begin']);

  nativeStart.resolve(listening);
  assert.deepEqual(await first, { status: 'skipped', reason: 'stale' });
  await cleanup;
  assert.deepEqual(calls, ['start:begin', 'start:end', 'stop', 'stop']);
});

test('a queued start waits for an in-flight stop', async () => {
  const calls: string[] = [];
  const nativeStop = deferred<typeof stopped>();
  const lifecycle = createWakeWordLifecycle({
    start: async () => {
      calls.push('native:start');
      return listening;
    },
    stop: async () => {
      calls.push('stop:begin');
      const status = await nativeStop.promise;
      calls.push('stop:end');
      return status;
    },
    isVoiceSessionActive: () => false,
  });
  const gen = lifecycle.activate();

  const stopTask = lifecycle.enqueueStop();
  await flushMicrotasks();
  assert.deepEqual(calls, ['stop:begin']);

  const startTask = lifecycle.start(gen, async () => true);
  await flushMicrotasks();
  assert.deepEqual(calls, ['stop:begin']);

  nativeStop.resolve(stopped);
  await stopTask;
  assert.deepEqual(await startTask, { status: 'started', value: listening });
  assert.deepEqual(calls, ['stop:begin', 'stop:end', 'native:start']);
});

test('duplicate start requests in one generation are coalesced', async () => {
  const { calls, lifecycle } = harness();
  const permission = deferred<boolean>();
  const gen = lifecycle.activate();

  const first = lifecycle.start(gen, async () => {
    calls.push('permission:begin');
    await permission.promise;
    return true;
  });
  await flushMicrotasks();
  assert.deepEqual(await lifecycle.start(gen, async () => true), {
    status: 'skipped',
    reason: 'duplicate',
  });

  permission.resolve(true);
  assert.deepEqual(await first, { status: 'started', value: listening });
  assert.deepEqual(calls, ['permission:begin', 'native:start']);
});

test('detach invalidates the generation without stopping the native service', async () => {
  const { calls, lifecycle } = harness();
  const gen = lifecycle.activate();

  assert.deepEqual(await lifecycle.start(gen, async () => true), { status: 'started', value: listening });
  lifecycle.detach(gen);
  await flushMicrotasks();

  assert.equal(lifecycle.isCurrent(gen), false);
  assert.deepEqual(calls, ['native:start'], 'detach must not stop the wake service');
});

test('a start completing after detach does not stop the service as stale', async () => {
  const calls: string[] = [];
  const permission = deferred<boolean>();
  const lifecycle = createWakeWordLifecycle({
    start: async () => {
      calls.push('native:start');
      return listening;
    },
    stop: async () => {
      calls.push('native:stop');
      return stopped;
    },
    isVoiceSessionActive: () => false,
  });
  const gen = lifecycle.activate();
  const pending = lifecycle.start(gen, async () => {
    await permission.promise;
    return true;
  });
  await flushMicrotasks();
  lifecycle.detach(gen);
  permission.resolve(true);

  assert.deepEqual(await pending, { status: 'skipped', reason: 'stale' });
  assert.deepEqual(calls, [], 'detached (unmounted) effect must leave the service running');
});

test('enqueueStop still stops the service after a detach', async () => {
  const { calls, lifecycle } = harness();
  const gen = lifecycle.activate();
  assert.deepEqual(await lifecycle.start(gen, async () => true), { status: 'started', value: listening });
  lifecycle.detach(gen);
  await lifecycle.enqueueStop();
  assert.deepEqual(calls, ['native:start', 'native:stop']);
});
