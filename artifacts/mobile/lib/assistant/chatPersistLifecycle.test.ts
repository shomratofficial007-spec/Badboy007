import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installChatPersistLifecycleFlush,
  type ChatPersistAppStateLike,
  type ChatPersistDocumentLike,
  type ChatPersistEventTargetLike,
} from './chatPersistLifecycle';

function createEventTarget() {
  const listeners = new Map<string, Set<() => void>>();
  const target: ChatPersistEventTargetLike = {
    addEventListener(type, listener) {
      const bucket = listeners.get(type) ?? new Set();
      bucket.add(listener);
      listeners.set(type, bucket);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    target,
    fire(type: string) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createDocument() {
  const events = createEventTarget();
  const documentTarget = events.target as ChatPersistDocumentLike;
  documentTarget.visibilityState = 'visible';
  return { ...events, documentTarget };
}

test('pagehide flushes synchronously and visibilitychange(hidden) flushes', () => {
  const window = createEventTarget();
  const { documentTarget, fire: fireDocument, count: countDocumentListeners } = createDocument();
  const calls: string[] = [];
  const uninstall = installChatPersistLifecycleFlush({
    flush: () => calls.push('flush'),
    flushSync: () => calls.push('flushSync'),
    windowTarget: window.target,
    documentTarget,
    appState: null,
  });

  window.fire('pagehide');
  assert.deepEqual(calls, ['flushSync']);

  documentTarget.visibilityState = 'hidden';
  fireDocument('visibilitychange');
  assert.deepEqual(calls, ['flushSync', 'flushSync']);

  documentTarget.visibilityState = 'visible';
  fireDocument('visibilitychange');
  assert.deepEqual(calls, ['flushSync', 'flushSync'], 'visible must not write twice');

  uninstall();
  assert.equal(window.count('pagehide'), 0);
  assert.equal(countDocumentListeners('visibilitychange'), 0);
});

test('native AppState background and inactive flush, active does not', () => {
  const handlers: Array<(state: string) => void> = [];
  const appState: ChatPersistAppStateLike = {
    addEventListener(type, listener) {
      assert.equal(type, 'change');
      handlers.push(listener);
      return { remove: () => { handlers.length = 0; } };
    },
  };
  const calls: string[] = [];
  const uninstall = installChatPersistLifecycleFlush({
    flush: () => calls.push('flush'),
    flushSync: () => calls.push('flushSync'),
    windowTarget: null,
    documentTarget: null,
    appState,
  });

  handlers[0]('active');
  assert.deepEqual(calls, []);
  handlers[0]('inactive');
  handlers[0]('background');
  assert.deepEqual(calls, ['flushSync', 'flushSync']);

  uninstall();
  assert.equal(handlers.length, 0);
});

test('syncOnExit=false keeps the microtask flush path', () => {
  const window = createEventTarget();
  const calls: string[] = [];
  installChatPersistLifecycleFlush({
    flush: () => calls.push('flush'),
    flushSync: () => calls.push('flushSync'),
    windowTarget: window.target,
    documentTarget: null,
    appState: null,
    syncOnExit: false,
  });

  window.fire('pagehide');
  assert.deepEqual(calls, ['flush']);
});

test('ignores non-DOM globals and incomplete event target APIs', () => {
  const calls: string[] = [];
  const incompleteWindow = {
    addEventListener: () => calls.push('window-listener'),
  } as unknown as ChatPersistEventTargetLike;
  const malformedDocument = {} as unknown as ChatPersistDocumentLike;
  let appStateListenerCalls = 0;
  const malformedAppState = {
    addEventListener: () => {
      appStateListenerCalls += 1;
      return undefined;
    },
  } as unknown as ChatPersistAppStateLike;

  let uninstall: (() => void) | undefined;
  assert.doesNotThrow(() => {
    uninstall = installChatPersistLifecycleFlush({
      flush: () => calls.push('flush'),
      flushSync: () => calls.push('flushSync'),
      windowTarget: incompleteWindow,
      documentTarget: malformedDocument,
      appState: malformedAppState,
    });
  });
  assert.doesNotThrow(() => uninstall?.());
  assert.equal(appStateListenerCalls, 1, 'valid AppState listeners still attach');
  assert.deepEqual(calls, [], 'invalid page listeners are never invoked');
});

test('native global aliased as window does not crash lifecycle installation', () => {
  const nativeGlobal = { process: {} } as unknown as ChatPersistEventTargetLike;
  let flushes = 0;
  let uninstall: (() => void) | undefined;
  assert.doesNotThrow(() => {
    uninstall = installChatPersistLifecycleFlush({
      flush: () => { flushes += 1; },
      flushSync: () => { flushes += 1; },
      windowTarget: nativeGlobal,
      documentTarget: null,
      appState: null,
    });
  });
  assert.doesNotThrow(() => uninstall?.());
  assert.equal(flushes, 0);
});
