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

  const run = () => {
    if (!hasPending) return;
    const value = pending as Value;
    pending = undefined;
    hasPending = false;
    Promise.resolve()
      .then(() => persist(value))
      .catch(onError);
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
