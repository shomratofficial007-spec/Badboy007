export interface ChatPersistTimers {
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
}

export const CHAT_PERSIST_DEBOUNCE_MS = 400;

const DEFAULT_TIMERS: ChatPersistTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms) as unknown as number,
  clearTimeout: (handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>),
};

/**
 * Coalesces rapid chat-history updates (for example streamed chunks rendered
 * every animation frame) into one trailing write. `flush` forces the pending
 * write for app background/unmount; `cancel` drops it for an explicit clear.
 */
export function createChatPersistScheduler<Value>(
  persist: (value: Value) => Promise<void> | void,
  onError: (error: unknown) => void,
  options: { delayMs?: number; timers?: ChatPersistTimers } = {},
) {
  const delayMs = options.delayMs ?? CHAT_PERSIST_DEBOUNCE_MS;
  const timers = options.timers ?? DEFAULT_TIMERS;
  let timer: number | null = null;
  let pending: Value | undefined;
  let hasPending = false;

  const takePending = (): { value: Value } | null => {
    if (!hasPending) return null;
    const value = pending as Value;
    pending = undefined;
    hasPending = false;
    return { value };
  };

  const run = () => {
    const next = takePending();
    if (!next) return;
    Promise.resolve()
      .then(() => persist(next.value))
      .catch(onError);
  };

  // Page-unload handlers (web `pagehide`, native app termination) cannot wait
  // for a microtask, so start the write inside the event handler itself.
  const runSync = () => {
    const next = takePending();
    if (!next) return;
    try {
      const result = persist(next.value);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(onError);
      }
    } catch (error) {
      onError(error);
    }
  };

  return {
    schedule(value: Value) {
      pending = value;
      hasPending = true;
      if (timer !== null) timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    },
    flush() {
      if (timer !== null) {
        timers.clearTimeout(timer);
        timer = null;
      }
      run();
    },
    /** Flush a pending write synchronously for pagehide/termination handlers. */
    flushSync() {
      if (timer !== null) {
        timers.clearTimeout(timer);
        timer = null;
      }
      runSync();
    },
    cancel() {
      if (timer !== null) {
        timers.clearTimeout(timer);
        timer = null;
      }
      pending = undefined;
      hasPending = false;
    },
  };
}
