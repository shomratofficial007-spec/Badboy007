import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runWakeWordRetry } from './wakeWordRetry';

const starting = { state: 'starting' };
const listening = { state: 'listening' };

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test('a retry invalidated during cleanup stops and never starts the listener again', async () => {
  let current = true;
  let startCalls = 0;
  let stopCalls = 0;
  let statusCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => {
      statusCalls += 1;
      return starting;
    },
    sleep: async () => {
      // Cleanup tears down the effect during the first status wait.
      current = false;
    },
    isCurrent: () => current,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 3, statusChecks: 3, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.deepEqual(outcome, { status: 'stale' });
  assert.equal(startCalls, 1);
  assert.equal(statusCalls, 0);
  assert.equal(stopCalls, 1);
});

test('a new generation starts while the old retry waits, and the old retry cannot start again', async () => {
  let activeGeneration = 1;
  let startCalls = 0;
  let stopCalls = 0;
  let retryDelays = 0;

  const oldOutcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => starting,
    sleep: async () => {
      // Characterizes a settings/effect reload during the retry delay.
      retryDelays += 1;
      activeGeneration = 2;
    },
    isCurrent: () => activeGeneration === 1,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 2, statusChecks: 0, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.deepEqual(oldOutcome, { status: 'stale' });
  assert.equal(startCalls, 1);
  assert.equal(stopCalls, 1);
  assert.equal(retryDelays, 1);

  const newOutcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return listening;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => listening,
    sleep: async () => {},
    isCurrent: () => activeGeneration === 2,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  });

  assert.deepEqual(newOutcome, { status: 'listening' });
  assert.equal(startCalls, 2);
  assert.equal(stopCalls, 1);
});

test('a generation change during the permission prompt stops the listener that opens afterwards', async () => {
  const permission = deferred<typeof starting>();
  let current = true;
  let startCalls = 0;
  let stopCalls = 0;
  let statusCalls = 0;

  const pending = runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return permission.promise;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => {
      statusCalls += 1;
      return listening;
    },
    sleep: async () => {},
    isCurrent: () => current,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  });
  await flushMicrotasks();
  assert.equal(startCalls, 1);
  assert.equal(stopCalls, 0);

  // The effect was replaced while native start was waiting for permission.
  current = false;
  permission.resolve(starting);

  assert.deepEqual(await pending, { status: 'stale' });
  assert.equal(startCalls, 1);
  assert.equal(statusCalls, 0);
  assert.equal(stopCalls, 1);
});

test('a stale listener that reports listening is stopped instead of being accepted', async () => {
  let current = true;
  let startCalls = 0;
  let stopCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => {
      // The listener becomes ready at the same moment its effect is torn down.
      current = false;
      return listening;
    },
    sleep: async () => {},
    isCurrent: () => current,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 3, statusChecks: 3, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.deepEqual(outcome, { status: 'stale' });
  assert.equal(startCalls, 1);
  assert.equal(stopCalls, 1);
});

test('Voice Mode starting mid-retry cancels the retry and releases the microphone', async () => {
  let voiceSessionActive = false;
  let startCalls = 0;
  let stopCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => {
      voiceSessionActive = true;
      return starting;
    },
    sleep: async () => {},
    isCurrent: () => true,
    isAllowed: () => true,
    isVoiceSessionActive: () => voiceSessionActive,
  }, { attempts: 3, statusChecks: 3, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.deepEqual(outcome, { status: 'cancelled', reason: 'voice-session' });
  assert.equal(startCalls, 1);
  assert.equal(stopCalls, 1);
});

test('a warming listener is not stopped between attempts and can still reach listening', async () => {
  let startCalls = 0;
  let stopCalls = 0;
  let statusCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => {
      statusCalls += 1;
      // Attempt 1 polls twice while warming up; attempt 2 is ready at once.
      return statusCalls >= 3 ? listening : starting;
    },
    sleep: async () => {},
    isCurrent: () => true,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 3, statusChecks: 2, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.deepEqual(outcome, { status: 'listening' });
  assert.equal(startCalls, 2);
  // Stopping a 'starting' listener between attempts killed device resumes
  // just before the combined service finished loading its model.
  assert.equal(stopCalls, 0);
});

test('a listener timing out in a non-starting state is stopped before reporting failed', async () => {
  let startCalls = 0;
  let stopCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    // The listener settles into a stopped/idle-like state instead of warming
    // up: only a 'starting' timeout may leave it running between attempts.
    getStatus: async () => ({ state: 'stopped' }),
    sleep: async () => {},
    isCurrent: () => true,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 2, statusChecks: 1, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.equal(outcome.status, 'failed');
  assert.equal(startCalls, 2);
  // One stop per attempt: the non-starting timeout releases the listener
  // before the retry (and after the final attempt) instead of leaving it.
  assert.equal(stopCalls, 2);
});

test('all attempts timing out in starting reports failed without stopping the warming listener', async () => {
  let startCalls = 0;
  let stopCalls = 0;

  const outcome = await runWakeWordRetry({
    start: async () => {
      startCalls += 1;
      return starting;
    },
    stop: async () => {
      stopCalls += 1;
    },
    getStatus: async () => starting,
    sleep: async () => {},
    isCurrent: () => true,
    isAllowed: () => true,
    isVoiceSessionActive: () => false,
  }, { attempts: 2, statusChecks: 1, statusIntervalMs: 1, retryDelayMs: 1 });

  assert.equal(outcome.status, 'failed');
  assert.equal(startCalls, 2);
  assert.equal(stopCalls, 0);
});
