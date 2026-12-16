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
  const flushOnExit = () => {
    if (options.syncOnExit === false) {
      options.flush();
      return;
    }
    options.flushSync();
  };

  const handlePageHide = () => flushOnExit();
  const handleVisibilityChange = () => {
    if (options.documentTarget?.visibilityState === 'hidden') flushOnExit();
  };
  const handleAppStateChange = (state: string) => {
    if (state === 'background' || state === 'inactive') flushOnExit();
  };

  options.windowTarget?.addEventListener('pagehide', handlePageHide);
  options.documentTarget?.addEventListener('visibilitychange', handleVisibilityChange);
  const appStateSubscription = options.appState?.addEventListener('change', handleAppStateChange);

  return () => {
    options.windowTarget?.removeEventListener('pagehide', handlePageHide);
    options.documentTarget?.removeEventListener('visibilitychange', handleVisibilityChange);
    appStateSubscription?.remove();
  };
}
