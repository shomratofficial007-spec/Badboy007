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
    const ready = await dependencies.isTerminalReady?.(token) ?? true;
    if (!ready) {
      dependencies.onLog?.('local terminal not ready yet; not claiming a job');
      return 'idle';
    }
    // Re-check after the async readiness probe: stop() may have raced the
    // /health response. Claiming now would mark the job running and then
    // fail permanently against a stopped terminal.
    if (dependencies.isCancelled?.()) {
      dependencies.onLog?.('terminal poller cancelled before claim; not claiming a job');
      return 'idle';
    }
    const runningAfterReady = await dependencies.isTerminalRunning?.() ?? true;
    if (!runningAfterReady) {
      dependencies.onLog?.('terminal stopped before claim; not claiming a job');
      return 'idle';
    }
    const job = await dependencies.fetchNextJob();
    if (!job) return 'idle';
    // Never print the AI command itself; it can contain secrets or paths.
    dependencies.onLog?.(`job ${job.id}: running command [REDACTED] (${job.command.length} chars)`);
    let result: TerminalRunResult;
    try {
      result = await dependencies.runLocalCommand(job, token);
    } catch {
      // The job was already claimed as `running`; without a final result it
      // would stay stuck forever. Report a sanitized failure instead.
      dependencies.onLog?.(`job ${job.id}: local terminal request failed`);
      await dependencies.postJobResult(job.id, {
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: 'Local terminal request failed before returning a result.',
        truncated: false,
      });
      return 'error';
    }
    await dependencies.postJobResult(job.id, result);
    dependencies.onLog?.(`job ${job.id}: finished (exit ${result.exitCode ?? 'unknown'})`);
    return 'ran';
  } catch (cause) {
    dependencies.onLog?.(cause instanceof Error ? cause.message : 'terminal job polling failed');
    return 'error';
  }
}

export function startTerminalJobPolling(dependencies: TerminalJobPollerDependencies): { stop: () => void } {
  let inFlight = false;
  let stopped = false;
  const depsWithCancel: TerminalJobPollerDependencies = {
    ...dependencies,
    isCancelled: () => stopped || (dependencies.isCancelled?.() ?? false),
  };
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void pollTerminalJobOnce(depsWithCancel).finally(() => {
      inFlight = false;
    });
  };
  tick();
  const timer = setInterval(tick, dependencies.intervalMs ?? 3000);
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

type NextJobResponse = { job: TerminalJob | null };

async function fetchNextTerminalJob(): Promise<TerminalJob | null> {
  const response = await requestOwnerJson<NextJobResponse>('/terminal/jobs/next', 'GET');
  return response.job;
}

async function postTerminalJobResult(jobId: string, result: TerminalRunResult): Promise<void> {
  await requestOwnerJson(`/terminal/jobs/${encodeURIComponent(jobId)}/result`, 'POST', {
    exitCode: result.exitCode,
    signal: result.signal ?? null,
    stdout: result.stdout,
    stderr: result.stderr,
    truncated: result.truncated,
  });
}

async function runLocalTerminalCommand(job: TerminalJob, token: string): Promise<TerminalRunResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), job.timeoutMs + 5000);
  try {
    const response = await fetch(`${TERMINAL_HTTP_BASE_URL}/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-badboy-terminal-token': token,
      },
      body: JSON.stringify({ command: job.command, cwd: job.cwd, timeoutMs: job.timeoutMs }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({})) as Partial<TerminalRunResult> & { error?: string };
    if (!response.ok) {
      throw new Error(payload.error ?? `local terminal failed (HTTP ${response.status})`);
    }
    return {
      exitCode: typeof payload.exitCode === 'number' ? payload.exitCode : null,
      signal: payload.signal ?? null,
      stdout: typeof payload.stdout === 'string' ? payload.stdout : '',
      stderr: typeof payload.stderr === 'string' ? payload.stderr : '',
      truncated: payload.truncated === true,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeTerminalReady(token: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${TERMINAL_HTTP_BASE_URL}/health`, {
      headers: { 'x-badboy-terminal-token': token },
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
