/**
 * Flush pending debounced chat writes when the page/app may be going away.
 *
 * A trailing debounce schedules its write 400ms after the last streamed chunk.
 * React unmount cleanup is not guaranteed on a browser reload (and is skipped
 * when the OS kills a backgrounded native app), so the pending transcript must
 * be flushed from the page-lifecycle events themselves.
 */

export interface ChatPersistEventTargetLike {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface ChatPersistDocumentLike extends ChatPersistEventTargetLike {
  visibilityState?: string;
}

export interface ChatPersistAppStateLike {
  addEventListener: (
    type: 'change',
    listener: (state: string) => void,
  ) => { remove: () => void };
}

/**
 * React Native aliases `global` to `window` even though native globals do not
 * implement DOM event listeners. Only attach listeners when the runtime object
 * actually provides both methods.
 */
export function hasEventListenerPair(
  target: unknown,
): target is ChatPersistEventTargetLike {
  if (
    (typeof target !== 'object' && typeof target !== 'function') ||
    target === null
  ) {
    return false;
  }
  const candidate = target as Partial<ChatPersistEventTargetLike>;
  return (
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function'
  );
}

export interface InstallChatPersistLifecycleOptions {
  flush: () => void;
  flushSync: () => void;
  windowTarget?: ChatPersistEventTargetLike | null;
  documentTarget?: ChatPersistDocumentLike | null;
  appState?: ChatPersistAppStateLike | null;
  /**
   * Start the pending write synchronously on pagehide/background. Web storage
   * writes complete inside the handler; native storage is queued immediately.
   */
  syncOnExit?: boolean;
}

export function installChatPersistLifecycleFlush(
  options: InstallChatPersistLifecycleOptions,
): () => void {
  const windowTarget = hasEventListenerPair(options.windowTarget)
    ? options.windowTarget
    : null;
  const documentTarget = hasEventListenerPair(options.documentTarget)
    ? options.documentTarget
    : null;
  const appState =
    options.appState &&
    typeof options.appState.addEventListener === 'function'
      ? options.appState
      : null;

  const flushOnExit = () => {
    if (options.syncOnExit === false) {
      options.flush();
      return;
    }
    options.flushSync();
  };

  const handlePageHide = () => flushOnExit();
  const handleVisibilityChange = () => {
    if (documentTarget?.visibilityState === 'hidden') flushOnExit();
  };
  const handleAppStateChange = (state: string) => {
    if (state === 'background' || state === 'inactive') flushOnExit();
  };

  windowTarget?.addEventListener('pagehide', handlePageHide);
  documentTarget?.addEventListener('visibilitychange', handleVisibilityChange);
  const appStateSubscription = appState?.addEventListener('change', handleAppStateChange);

  return () => {
    windowTarget?.removeEventListener('pagehide', handlePageHide);
    documentTarget?.removeEventListener('visibilitychange', handleVisibilityChange);
    if (typeof appStateSubscription?.remove === 'function') {
      appStateSubscription.remove();
    }
  };
}
