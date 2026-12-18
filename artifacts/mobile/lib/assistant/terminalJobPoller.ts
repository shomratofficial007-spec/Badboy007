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
  onLog?: (message: string) => void;
  intervalMs?: number;
}

export async function pollTerminalJobOnce(
  dependencies: TerminalJobPollerDependencies,
): Promise<'idle' | 'ran' | 'error'> {
  try {
    const running = await dependencies.isTerminalRunning?.() ?? true;
    if (!running) return 'idle';
    const job = await dependencies.fetchNextJob();
    if (!job) return 'idle';
    const token = await dependencies.getLocalToken();
    if (!token) {
      dependencies.onLog?.(`job ${job.id}: local terminal token unavailable`);
      return 'error';
    }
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
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void pollTerminalJobOnce(dependencies).finally(() => {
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
    onLog,
  });
}
