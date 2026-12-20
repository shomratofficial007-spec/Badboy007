import { getTerminalLocalToken, TERMINAL_HTTP_BASE_URL } from './terminalEngine';
import { requestOwnerJson } from './ownerJsonRequest';

export interface TerminalJob {
  id: string;
  command: string;
  cwd: string | null;
  timeoutMs: number;
  status: string;
}

export interface TerminalRunResult {
  exitCode: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface TerminalJobPollerDependencies {
  fetchNextJob: () => Promise<TerminalJob | null>;
  postJobResult: (jobId: string, result: TerminalRunResult) => Promise<void>;
  runLocalCommand: (job: TerminalJob, token: string) => Promise<TerminalRunResult>;
  getLocalToken: () => string | null | Promise<string | null>;
  // True only while the native terminal engine is actually running. When it
  // stops (for example after a notification Exit), the poller must not claim
  // new jobs — an in-flight claim is still allowed to post its result.
  isTerminalRunning?: () => boolean | Promise<boolean>;
  // True only when the embedded Node server is already listening and accepts
  // this token (authenticated /health). The native running flag flips true
  // before Node finishes starting, so claiming a job in that window would
  // fail permanently on a server that is not listening yet. Checked BEFORE
  // claiming; an in-flight job keeps its existing result path.
  isTerminalReady?: (token: string) => boolean | Promise<boolean>;
  // True after stop() — checked after async readiness probes and again
  // immediately before claim so a stop that races a successful /health
  // response cannot claim a job against a terminal that is already shutting
  // down.
  isCancelled?: () => boolean;
  onLog?: (message: string) => void;
  intervalMs?: number;
  // Delay between result-post retries (tests pass 0). A failed POST never
  // turns a finished command into a failure result: the SAME result is
  // re-posted, and a server "already finished" reply counts as success.
  retryDelayMs?: number;
  maxPostAttempts?: number;
}

export async function pollTerminalJobOnce(
  dependencies: TerminalJobPollerDependencies,
): Promise<'idle' | 'ran' | 'error'> {
  try {
    if (dependencies.isCancelled?.()) return 'idle';
    const running = await dependencies.isTerminalRunning?.() ?? true;
    if (!running) return 'idle';
    // Resolve the token and Node readiness BEFORE claiming: claiming marks
    // the job `running` server-side, so anything that can never reach the
    // local server (no token yet, listener not up yet) must bail out while
    // the job is still queued for the next poll.
    const token = await dependencies.getLocalToken();
    if (!token) {
      dependencies.onLog?.('local terminal token unavailable; not claiming a job');
      return 'idle';
    }
    if (dependencies.isTerminalReady) {
      const ready = await dependencies.isTerminalReady(token);
      if (!ready) {
        dependencies.onLog?.('local terminal not ready yet; not claiming a job');
        return 'idle';
      }
    }
    // Re-check after the async readiness probe: stop() may have raced the
    // successful /health response, and claiming now would leave a job that
    // fails permanently against a stopped terminal.
    if (dependencies.isCancelled?.()) {
      dependencies.onLog?.('terminal poller cancelled before claim; not claiming a job');
      return 'idle';
    }
    const stillRunning = await dependencies.isTerminalRunning?.() ?? true;
    if (!stillRunning) {
      dependencies.onLog?.('terminal stopped before claim; not claiming a job');
      return 'idle';
    }
    const job = await dependencies.fetchNextJob();
    if (!job) return 'idle';
    // Never log raw AI command text: it can contain secrets or tokens.
    dependencies.onLog?.(`claimed terminal job ${job.id}: [REDACTED]`);
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    // Posting the result is a separate failure domain from running the
    // command. A transient Worker failure must never rewrite a completed
    // command as failed: re-post the SAME result, and treat the server's
    // "already finished" (409) reply as success because an earlier POST
    // evidently landed and its stored result is final.
    // The Worker rejects JSON bodies over 200,000 chars (413) before the
    // job is finalized, and escaping can expand output several-fold, so
    // bound the encoded result BEFORE the first POST: cap each output
    // field at the server's per-field limit and shrink the larger field
    // until the encoded payload fits, marking the result truncated while
    // keeping the real exit code. Retries then re-post this same bounded
    // result instead of an eternally rejected oversized one.
    // Measure the exact JSON that will be sent and allow everything the
    // Worker accepts (200,000 chars); only beyond that is output cut.
    const MAX_RESULT_JSON_CHARS = 200_000;
    const MAX_OUTPUT_FIELD_CHARS = 70_000;
    const boundResultForPost = (input: TerminalRunResult): TerminalRunResult => {
      const bounded: TerminalRunResult = { ...input };
      let truncated = bounded.truncated;
      if (bounded.stdout.length > MAX_OUTPUT_FIELD_CHARS) {
        bounded.stdout = bounded.stdout.slice(0, MAX_OUTPUT_FIELD_CHARS);
        truncated = true;
      }
      if (bounded.stderr.length > MAX_OUTPUT_FIELD_CHARS) {
        bounded.stderr = bounded.stderr.slice(0, MAX_OUTPUT_FIELD_CHARS);
        truncated = true;
      }
      const encodedLength = () => JSON.stringify({
        exitCode: bounded.exitCode,
        signal: bounded.signal ?? null,
        stdout: bounded.stdout,
        stderr: bounded.stderr,
        truncated,
      }).length;
      while (encodedLength() > MAX_RESULT_JSON_CHARS && (bounded.stdout.length > 0 || bounded.stderr.length > 0)) {
        if (bounded.stdout.length >= bounded.stderr.length && bounded.stdout.length > 0) {
          bounded.stdout = bounded.stdout.slice(0, Math.floor(bounded.stdout.length / 2));
        } else {
          bounded.stderr = bounded.stderr.slice(0, Math.floor(bounded.stderr.length / 2));
        }
        truncated = true;
      }
      bounded.truncated = truncated;
      return bounded;
    };
    const postResultWithRetry = async (rawResult: TerminalRunResult): Promise<void> => {
      const result = boundResultForPost(rawResult);
      const maxAttempts = Math.max(1, dependencies.maxPostAttempts ?? 3);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await dependencies.postJobResult(job.id, result);
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes('already finished')) {
            dependencies.onLog?.(`terminal job ${job.id} result already recorded server-side; keeping it`);
            return;
          }
          if (attempt >= maxAttempts) throw error;
          dependencies.onLog?.(`terminal job ${job.id} result post attempt ${attempt} failed (${message}); retrying same result`);
          await sleep(dependencies.retryDelayMs ?? 250 * attempt);
        }
      }
    };
    let result: TerminalRunResult;
    try {
      result = await dependencies.runLocalCommand(job, token);
    } catch (error) {
      // The job was already claimed as `running`; without a final result it
      // would stay stuck. Post a failure result so the queue can move on.
      // The command never produced an exit code, so report null instead of
      // pretending it ran and exited non-zero.
      const message = error instanceof Error ? error.message : String(error);
      dependencies.onLog?.(`terminal job ${job.id} local terminal request failed: ${message}`);
      await postResultWithRetry({
        exitCode: null,
        stdout: '',
        stderr: message,
        truncated: false,
      });
      return 'error';
    }
    try {
      await postResultWithRetry(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dependencies.onLog?.(`terminal job ${job.id} finished locally but its result could not be posted after retries: ${message}`);
      return 'error';
    }
    dependencies.onLog?.(`terminal job ${job.id} finished (exit ${result.exitCode})`);
    return 'ran';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    dependencies.onLog?.(`terminal poller error: ${message}`);
    return 'error';
  }
}

export function startTerminalJobPolling(dependencies: TerminalJobPollerDependencies): { stop: () => void } {
  const intervalMs = dependencies.intervalMs ?? 2500;
  let stopped = false;
  let inFlight = false;
  const deps: TerminalJobPollerDependencies = {
    ...dependencies,
    isCancelled: () => stopped || (dependencies.isCancelled?.() ?? false),
  };
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      await pollTerminalJobOnce(deps);
    } finally {
      inFlight = false;
    }
  };
  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  void tick();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

async function fetchNextTerminalJob(): Promise<TerminalJob | null> {
  // requestOwnerJson resolves the API base and prepends `/api`; the Worker
  // route is GET /api/terminal/jobs/next (see functions/api/terminalJobs.ts).
  const payload = await requestOwnerJson<{ job: TerminalJob | null }>('/terminal/jobs/next', 'GET');
  return payload.job;
}

async function postTerminalJobResult(jobId: string, result: TerminalRunResult): Promise<void> {
  await requestOwnerJson<unknown>(`/terminal/jobs/${encodeURIComponent(jobId)}/result`, 'POST', {
    exitCode: result.exitCode,
    signal: result.signal ?? null,
    stdout: result.stdout,
    stderr: result.stderr,
    truncated: result.truncated,
  });
}

async function runLocalTerminalCommand(job: TerminalJob, token: string): Promise<TerminalRunResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(job.timeoutMs + 5000, 15000));
  try {
    const response = await fetch(`${TERMINAL_HTTP_BASE_URL}/run`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-badboy-terminal-token': token,
      },
      body: JSON.stringify({
        command: job.command,
        cwd: job.cwd,
        timeoutMs: job.timeoutMs,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`local terminal /run failed (${response.status}): ${text}`);
    }
    return (await response.json()) as TerminalRunResult;
  } finally {
    clearTimeout(timer);
  }
}

async function probeTerminalReady(_token: string): Promise<boolean> {
  // Do NOT send the terminal token on the readiness probe. /health is a
  // public loopback liveness check; shipping the long-lived token just to
  // learn the port is open would let any other local listener harvest it.
  // The token is still required (and only sent) when a job is claimed and
  // posted to /run.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${TERMINAL_HTTP_BASE_URL}/health`, {
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function startDefaultTerminalJobPolling(
  onLog?: (message: string) => void,
  isTerminalRunning?: () => boolean | Promise<boolean>,
): { stop: () => void } {
  return startTerminalJobPolling({
    fetchNextJob: fetchNextTerminalJob,
    postJobResult: postTerminalJobResult,
    runLocalCommand: runLocalTerminalCommand,
    getLocalToken: () => getTerminalLocalToken(),
    isTerminalRunning,
    isTerminalReady: probeTerminalReady,
    onLog,
  });
}
