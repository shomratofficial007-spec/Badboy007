/**
 * Authenticated device poller for the Worker <-> device internal-skill bridge.
 * Mirrors the terminal job poller: fetch one queued job, run the device
 * handler, post a bounded result. Jobs stay owner-scoped server-side.
 */
import { requestOwnerJson } from '../ownerJsonRequest';
import { getOwnerToken } from '../ownerAuth';
import { createInternalDeviceDispatcher, type InternalDeviceDispatcher } from './handlers';

export interface InternalDeviceJob {
  id: string;
  skillId: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface InternalDeviceJobResult {
  ok: boolean;
  output?: string;
  error?: string;
}

type OwnerRequester = <T>(
  path: string,
  method: 'GET' | 'POST' | 'DELETE',
  body?: Record<string, unknown>,
) => Promise<T>;

export interface InternalJobPollerDependencies {
  fetchNextJob: () => Promise<InternalDeviceJob | null>;
  postJobResult: (jobId: string, result: InternalDeviceJobResult) => Promise<void>;
  dispatch: (skillId: string, tool: string, args: Record<string, unknown>) => Promise<{ output: string }>;
  isEnabled?: () => boolean | Promise<boolean>;
  hasOwnerToken?: () => boolean | Promise<boolean>;
  onLog?: (message: string) => void;
}

const MAX_RESULT_CHARS = 60_000;

export function createInternalSkillJobClient(request: OwnerRequester = requestOwnerJson as OwnerRequester) {
  return {
    async fetchNextJob(): Promise<InternalDeviceJob | null> {
      const response = await request<{ job?: InternalDeviceJob | null }>('/internal-skills/jobs/next', 'GET');
      return response.job ?? null;
    },
    async postJobResult(jobId: string, result: InternalDeviceJobResult): Promise<void> {
      await request(`/internal-skills/jobs/${encodeURIComponent(jobId)}/result`, 'POST', { ...result });
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export async function pollInternalSkillJobOnce(
  deps: InternalJobPollerDependencies,
): Promise<'idle' | 'ran' | 'error'> {
  try {
    if (deps.isEnabled && !(await deps.isEnabled())) return 'idle';
    if (deps.hasOwnerToken && !(await deps.hasOwnerToken())) return 'idle';
    const job = await deps.fetchNextJob();
    if (!job) return 'idle';
    deps.onLog?.(`claimed internal-skill job ${job.id} (${job.skillId}/${job.tool})`);
    let result: InternalDeviceJobResult;
    try {
      const response = await deps.dispatch(job.skillId, job.tool, asRecord(job.args));
      const output = typeof response?.output === 'string' ? response.output : '';
      result = { ok: true, output: output.slice(0, MAX_RESULT_CHARS) };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.onLog?.(`internal-skill job ${job.id} failed locally: ${message}`);
      result = { ok: false, error: message.slice(0, 2000) };
    }
    try {
      await deps.postJobResult(job.id, result);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (/already finished|JOB_ALREADY_FINISHED/i.test(message)) {
        deps.onLog?.(`internal-skill job ${job.id} result already recorded server-side`);
        return result.ok ? 'ran' : 'error';
      }
      deps.onLog?.(`internal-skill job ${job.id} result could not be posted: ${message}`);
      return 'error';
    }
    deps.onLog?.(`internal-skill job ${job.id} finished (${result.ok ? 'ok' : 'failed'})`);
    return result.ok ? 'ran' : 'error';
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    deps.onLog?.(`internal-skill poll failed: ${message}`);
    return 'error';
  }
}

export interface StartInternalSkillPollingOptions extends Partial<InternalJobPollerDependencies> {
  intervalMs?: number;
  onLog?: (message: string) => void;
}

export function startInternalSkillJobPolling(
  options: StartInternalSkillPollingOptions = {},
): () => void {
  const client = createInternalSkillJobClient();
  const dispatch: InternalDeviceDispatcher = createInternalDeviceDispatcher();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  const intervalMs = Math.max(1000, options.intervalMs ?? 15_000);
  const log = options.onLog;

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => { void tick(); }, intervalMs);
  };

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await pollInternalSkillJobOnce({
        fetchNextJob: options.fetchNextJob ?? client.fetchNextJob,
        postJobResult: options.postJobResult ?? client.postJobResult,
        dispatch: options.dispatch ?? dispatch,
        isEnabled: options.isEnabled,
        hasOwnerToken: options.hasOwnerToken ?? (async () => Boolean(await getOwnerToken())),
        onLog: log,
      });
    } finally {
      running = false;
      schedule();
    }
  };

  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
