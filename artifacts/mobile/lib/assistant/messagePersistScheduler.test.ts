import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatPersistScheduler, type ChatPersistTimers } from './messagePersistScheduler';

function createFakeTimers() {
  let nextHandle = 0;
  const pending = new Map<number, () => void>();
  const timers: ChatPersistTimers = {
    setTimeout: (callback) => {
      const handle = ++nextHandle;
      pending.set(handle, callback);
      return handle;
    },
    clearTimeout: (handle) => {
      pending.delete(handle);
    },
  };
  return {
    timers,
    pending,
    fireAll() {
      for (const [handle, callback] of [...pending.entries()]) {
        pending.delete(handle);
        callback();
      }
    },
  };
}

test('rapid chat updates coalesce into one trailing persist of the latest value', async () => {
  const fake = createFakeTimers();
  const persisted: string[] = [];
  const errors: unknown[] = [];
  const scheduler = createChatPersistScheduler<string>(
    (value) => { persisted.push(value); },
    (error) => errors.push(error),
    { delayMs: 400, timers: fake.timers },
  );

  scheduler.schedule('first');
  scheduler.schedule('second');
  scheduler.schedule('third');
  assert.equal(fake.pending.size, 1);
  assert.deepEqual(persisted, []);

  fake.fireAll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(persisted, ['third']);
  assert.deepEqual(errors, []);
});

test('flush writes a pending update immediately and cancel drops it', async () => {
  const fake = createFakeTimers();
  const persisted: string[] = [];
  const scheduler = createChatPersistScheduler<string>(
    (value) => { persisted.push(value); },
    () => {},
    { delayMs: 400, timers: fake.timers },
  );

  scheduler.schedule('pending-flush');
  scheduler.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(persisted, ['pending-flush']);
  assert.equal(fake.pending.size, 0);

  scheduler.schedule('pending-cancel');
  scheduler.cancel();
  fake.fireAll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(persisted, ['pending-flush']);
});

test('flushSync writes the pending value inside a pagehide handler', () => {
  const fake = createFakeTimers();
  const persisted: string[] = [];
  const scheduler = createChatPersistScheduler<string>(
    (value) => { persisted.push(value); },
    () => {},
    { delayMs: 400, timers: fake.timers },
  );

  scheduler.schedule('last-streamed-chunk');
  assert.deepEqual(persisted, []);
  scheduler.flushSync();
  // No setImmediate/microtask wait: web pagehide cannot yield to the event loop.
  assert.deepEqual(persisted, ['last-streamed-chunk']);
  assert.equal(fake.pending.size, 0);

  scheduler.flushSync();
  assert.deepEqual(persisted, ['last-streamed-chunk']);
});

test('flushSync routes synchronous and asynchronous persist failures to onError', async () => {
  const fake = createFakeTimers();
  const errors: unknown[] = [];
  let mode: 'throw' | 'reject' = 'throw';
  const scheduler = createChatPersistScheduler<string>(
    () => {
      if (mode === 'throw') throw new Error('sync disk full');
      return Promise.reject(new Error('async disk full'));
    },
    (error) => errors.push(error),
    { delayMs: 400, timers: fake.timers },
  );

  scheduler.schedule('a');
  scheduler.flushSync();
  assert.match((errors[0] as Error).message, /sync disk full/);

  mode = 'reject';
  scheduler.schedule('b');
  scheduler.flushSync();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match((errors[1] as Error).message, /async disk full/);
});

test('persist failures are routed to onError instead of becoming unhandled rejections', async () => {
  const fake = createFakeTimers();
  const errors: unknown[] = [];
  const scheduler = createChatPersistScheduler<string>(
    async () => { throw new Error('disk full'); },
    (error) => errors.push(error),
    { delayMs: 400, timers: fake.timers },
  );

  scheduler.schedule('value');
  fake.fireAll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.match((errors[0] as Error).message, /disk full/);
});
