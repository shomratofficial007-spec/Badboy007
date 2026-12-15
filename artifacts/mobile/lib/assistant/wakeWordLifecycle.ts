import { createSerialTaskQueue } from './serialTaskQueue';

export interface WakeWordLifecycleStatus {
  state: string;
  message?: string;
}

export interface WakeWordLifecycleOptions {
  start(): Promise<WakeWordLifecycleStatus>;
  stop(): Promise<unknown>;
  /** True only while an actual Voice Mode session owns the microphone. */
  isVoiceSessionActive(): boolean;
}

export type WakeWordStartOutcome =
  | { status: 'started'; value: WakeWordLifecycleStatus }
  | {
      status: 'skipped';
      reason: 'stale' | 'duplicate' | 'voice-session' | 'permission-denied';
    };

/**
 * Coordinates the Android wake-word listener across React effect reloads.
 *
 * Every native start/stop operation must run through this object. Start and
 * stop tasks share one FIFO queue, so a cleanup stop can never overtake an
 * in-flight start and a restart waits for the previous attempt to finish.
 *
 * A generation token invalidates work owned by a torn-down effect. Stale
 * permission prompts/rejections resolve as skipped instead of mutating the
 * newer effect's state or opening the microphone.
 */
export function createWakeWordLifecycle(options: WakeWordLifecycleOptions) {
  const queue = createSerialTaskQueue();
  let generation = 0;
  let startPending = false;
  // Set by detach(): a start that completes after its effect detached must
  // NOT stop the native service — the service lifetime now follows the
  // wake-word setting, not any single screen mount (2026-12-14 fix: swiping
  // the app away used to kill background wake listening via cleanup stop).
  let keepServiceOnStale = false;

  const enqueueStop = (): Promise<void> => {
    keepServiceOnStale = false;
    return queue.enqueue(() => options.stop()).then(() => undefined);
  };

  return {
    /** Starts a new effect generation and invalidates all older work. */
    activate(): number {
      generation += 1;
      startPending = false;
      return generation;
    },

    /** Invalidates older work without queueing another stop. */
    invalidate(): number {
      generation += 1;
      startPending = false;
      return generation;
    },

    isCurrent(candidate: number): boolean {
      return candidate === generation;
    },

    currentGeneration(): number {
      return generation;
    },

    /**
     * Runs a complete native sequence (for example the resume retry loop) in
     * the same queue. Tasks passed here must call native start/stop directly:
     * nesting another queue task would deadlock.
     */
    enqueue<T>(task: () => Promise<T> | T): Promise<T> {
      return queue.enqueue(task);
    },

    /** Queues a wake-word stop behind any in-flight start. */
    enqueueStop,

    /**
     * Queues a wake-word start for the given effect generation. Only one start
     * may be pending per generation, and a Voice Mode session suppresses it.
     */
    async start(
      candidate: number,
      beforeStart: () => Promise<boolean>,
    ): Promise<WakeWordStartOutcome> {
      if (candidate !== generation) {
        return { status: 'skipped', reason: 'stale' };
      }
      if (startPending) {
        return { status: 'skipped', reason: 'duplicate' };
      }
      startPending = true;

      return queue.enqueue(async () => {
        try {
          if (candidate !== generation) {
            return { status: 'skipped', reason: 'stale' };
          }
          if (options.isVoiceSessionActive()) {
            return { status: 'skipped', reason: 'voice-session' };
          }

          let permitted = false;
          try {
            permitted = await beforeStart();
          } catch (cause) {
            // A stale permission request must not surface as an error in the
            // newer effect that now owns the listener.
            if (candidate !== generation) {
              return { status: 'skipped', reason: 'stale' };
            }
            throw cause;
          }
          if (candidate !== generation) {
            return { status: 'skipped', reason: 'stale' };
          }
          if (!permitted) {
            return { status: 'skipped', reason: 'permission-denied' };
          }
          // Voice Mode may have started while the permission dialog was open.
          if (options.isVoiceSessionActive()) {
            return { status: 'skipped', reason: 'voice-session' };
          }

          try {
            const value = await options.start();
            if (candidate !== generation) {
              // This queued task still owns the native boundary, so release
              // the microphone before the next queued task runs — unless the
              // owning effect detached without stopping (service must stay
              // alive for background wake listening; see detach()).
              if (!keepServiceOnStale) {
                await options.stop().catch(() => undefined);
              }
              return { status: 'skipped', reason: 'stale' };
            }
            return { status: 'started', value };
          } catch (cause) {
            if (candidate !== generation) {
              return { status: 'skipped', reason: 'stale' };
            }
            throw cause;
          }
        } finally {
          if (candidate === generation) startPending = false;
        }
      });
    },

    /**
     * Invalidates an effect generation and queues its cleanup stop. The
     * generation advances immediately so a pending permission prompt cannot
     * open the microphone after unmount or a settings change.
     */
    async cleanup(candidate: number): Promise<void> {
      if (candidate !== generation) return;
      generation += 1;
      startPending = false;
      await enqueueStop().catch(() => undefined);
    },

    /**
     * Invalidates an effect generation WITHOUT stopping the native service.
     * Used when a screen unmounts (e.g. the app is swiped away): wake
     * listening is owned by the wakeWordEnabled setting, not by screen
     * lifetime, so background detection must keep running. Turning the
     * setting off still stops the service via enqueueStop() at the call
     * site. A start already in flight completes without the stale-stop
     * release (see keepServiceOnStale above).
     */
    detach(candidate: number): void {
      if (candidate !== generation) return;
      generation += 1;
      startPending = false;
      keepServiceOnStale = true;
    },
  };
}

export type WakeWordLifecycle = ReturnType<typeof createWakeWordLifecycle>;
