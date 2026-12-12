export interface WakeWordRetryStatus {
  state: string;
  message?: string;
}

export interface WakeWordRetryDependencies {
  start(): Promise<WakeWordRetryStatus>;
  stop(): Promise<unknown>;
  getStatus(): Promise<WakeWordRetryStatus>;
  sleep(ms: number): Promise<void>;
  /** False once the owning effect generation has been torn down or replaced. */
  isCurrent(): boolean;
  /** False when wake-word settings/consent/permission no longer allow capture. */
  isAllowed(): boolean;
  /** True while Voice Mode owns the microphone. */
  isVoiceSessionActive(): boolean;
}

export interface WakeWordRetryLimits {
  attempts?: number;
  statusChecks?: number;
  statusIntervalMs?: number;
  retryDelayMs?: number;
}

export type WakeWordRetryOutcome =
  | { status: 'listening' }
  | { status: 'stale' }
  | { status: 'cancelled'; reason: 'disabled' | 'voice-session' }
  | { status: 'permission-denied'; message: string }
  | { status: 'failed'; message: string };

const DEFAULT_ATTEMPTS = 3;
// 60 polls x 150ms = 9s per attempt: the combined wake service needs a few
// seconds on slower devices to load the model and open the recorder before
// it can report 'listening' (seen on a real Android 12 device, where the
// old 3.6s window kept expiring mid-warmup and each retry stopped the
// service just before it became ready).
const DEFAULT_STATUS_CHECKS = 60;
const DEFAULT_STATUS_INTERVAL_MS = 150;
const DEFAULT_RETRY_DELAY_MS = 400;
const DEFAULT_ERROR = 'Hey Badboy পুনরায় চালু করা যায়নি।';

function permissionDenied(message: string): boolean {
  return /permission/i.test(message);
}

/**
 * Starts the wake listener and waits for it to report `listening`.
 *
 * This function must run inside the wake-word lifecycle queue. Every async
 * boundary re-checks the owning generation, so a retry that was invalidated by
 * an effect cleanup can never start the microphone again for an old effect.
 */
export async function runWakeWordRetry(
  dependencies: WakeWordRetryDependencies,
  limits: WakeWordRetryLimits = {},
): Promise<WakeWordRetryOutcome> {
  const attempts = limits.attempts ?? DEFAULT_ATTEMPTS;
  const statusChecks = limits.statusChecks ?? DEFAULT_STATUS_CHECKS;
  const statusIntervalMs = limits.statusIntervalMs ?? DEFAULT_STATUS_INTERVAL_MS;
  const retryDelayMs = limits.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  let lastError = DEFAULT_ERROR;

  const stopSafely = async () => {
    await dependencies.stop().catch(() => undefined);
  };

  const cancellation = (): WakeWordRetryOutcome | null => {
    if (!dependencies.isCurrent()) return { status: 'stale' };
    if (!dependencies.isAllowed()) return { status: 'cancelled', reason: 'disabled' };
    if (dependencies.isVoiceSessionActive()) return { status: 'cancelled', reason: 'voice-session' };
    return null;
  };

  const initialCancellation = cancellation();
  if (initialCancellation) return initialCancellation;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let status: WakeWordRetryStatus;
    try {
      status = await dependencies.start();
    } catch (cause) {
      // A cleanup/new generation can win while the native permission prompt is
      // open. Release any partial listener and never retry for the old effect.
      if (!dependencies.isCurrent()) {
        await stopSafely();
        return { status: 'stale' };
      }
      lastError = cause instanceof Error ? cause.message : lastError;
      if (permissionDenied(lastError)) {
        await stopSafely();
        return { status: 'permission-denied', message: lastError };
      }
      const cancelled = cancellation();
      if (cancelled) {
        await stopSafely();
        return cancelled;
      }
      await stopSafely();
      if (attempt + 1 < attempts) {
        await dependencies.sleep(retryDelayMs);
        const afterDelay = cancellation();
        if (afterDelay) return afterDelay;
      }
      continue;
    }

    // start() may have opened the native listener. If ownership changed while
    // it was starting, stop it inside this queued task before returning.
    const afterStart = cancellation();
    if (afterStart) {
      await stopSafely();
      return afterStart;
    }

    for (let check = 0; check < statusChecks; check += 1) {
      if (status.state === 'listening') return { status: 'listening' };
      if (status.state === 'error') {
        lastError = status.message ?? lastError;
        break;
      }

      const beforePoll = cancellation();
      if (beforePoll) {
        await stopSafely();
        return beforePoll;
      }
      await dependencies.sleep(statusIntervalMs);
      const afterSleep = cancellation();
      if (afterSleep) {
        await stopSafely();
        return afterSleep;
      }

      try {
        status = await dependencies.getStatus();
      } catch (cause) {
        if (!dependencies.isCurrent()) {
          await stopSafely();
          return { status: 'stale' };
        }
        lastError = cause instanceof Error ? cause.message : lastError;
        break;
      }
      if (!dependencies.isCurrent()) {
        await stopSafely();
        return { status: 'stale' };
      }
      // Voice Mode or a settings change can win while getStatus() is in
      // flight. Re-check before accepting a listening report from this task.
      const afterStatus = cancellation();
      if (afterStatus) {
        await stopSafely();
        return afterStatus;
      }
    }

    if (status.state === 'error') lastError = status.message ?? lastError;
    else if (status.state !== 'listening') {
      lastError = 'Android-এর Hey Badboy listener চালু হতে সময় নিচ্ছে।';
    }

    if (permissionDenied(lastError)) {
      await stopSafely();
      return { status: 'permission-denied', message: lastError };
    }

    const beforeRetry = cancellation();
    if (beforeRetry) {
      await stopSafely();
      return beforeRetry;
    }
    // 'starting' means the service is still warming up (model load +
    // recorder init). Stopping it here killed every resume attempt just
    // before 'listening'. Leave it running: the next attempt's start()
    // reuses the warming worker, and even after the final attempt the
    // chat effect's status subscription flips wakeWordReady when the
    // listener finally reports 'listening'. Only a hard 'error' state
    // (or an exception above) releases the listener between attempts.
    const timedOutStarting = status.state === 'starting';
    if (!timedOutStarting) await stopSafely();
    if (attempt + 1 < attempts) {
      await dependencies.sleep(retryDelayMs);
      const afterDelay = cancellation();
      if (afterDelay) {
        await stopSafely();
        return afterDelay;
      }
    }
  }

  return { status: 'failed', message: lastError };
}
