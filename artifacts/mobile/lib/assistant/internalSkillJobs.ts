/**
 * Helpers for queued internal-skill device jobs.
 *
 * Device-backed internal skills return a small `{ queued: true, jobId, ... }`
 * acknowledgement from the Worker; the real result is produced later by the
 * authenticated device poller. These helpers extract that acknowledgement
 * from the untrusted-framed capability response, poll the owner-scoped job
 * status endpoint with a bounded timeout, and format the final job result.
 */

export type InternalSkillJobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface InternalSkillJob {
  id: string;
  skillId: string;
  tool: string;
  args: Record<string, unknown>;
  status: InternalSkillJobStatus;
  result: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueuedInternalSkillJob {
  jobId: string;
  skillId: string;
  tool: string;
}

/** Device-backed skill tools that may enqueue durable device jobs. */
export const DEVICE_INTERNAL_TOOLS: Readonly<Record<string, readonly string[]>> = {
  browser_control: ['browser_open', 'browser_read', 'browser_click', 'browser_fill', 'browser_screenshot'],
  file_management: ['device_list_files', 'device_read_file'],
  mini_app_development: ['mini_app_create', 'mini_app_validate', 'mini_app_run', 'mini_app_sign', 'mini_app_install'],
  reverse_engineering: ['inspect_package_file'],
  pet_pack: ['pet_generate', 'pet_set_pack', 'pet_show', 'pet_hide'],
};

const JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_PREVIEW_HTML_CHARS = 60_000;

export function isDeviceInternalTool(skillId: string, tool: string): boolean {
  const tools = DEVICE_INTERNAL_TOOLS[skillId];
  return Array.isArray(tools) && tools.includes(tool);
}

function parseQueuedJobRecord(value: unknown): QueuedInternalSkillJob | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.queued !== true || record.status !== 'queued') return null;
  if (typeof record.jobId !== 'string' || !JOB_ID_PATTERN.test(record.jobId)) return null;
  if (typeof record.skillId !== 'string' || typeof record.tool !== 'string') return null;
  if (!isDeviceInternalTool(record.skillId, record.tool)) return null;
  return { jobId: record.jobId, skillId: record.skillId, tool: record.tool };
}

function findQueuedJobInText(raw: string): QueuedInternalSkillJob | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidates: string[] = [trimmed];
  for (const line of trimmed.split(/\r?\n/)) {
    const candidate = line.trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) candidates.push(candidate);
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = parseQueuedJobRecord(JSON.parse(candidate));
      if (parsed) return parsed;
    } catch {
      // Not JSON; continue with other candidate slices.
    }
  }
  return null;
}

/**
 * Detect a queued device job acknowledgement inside a capability run result.
 * Only internal capabilities whose selected tool is a known device-backed
 * tool are considered, so external/synthesized output cannot spoof a job.
 */
export function extractQueuedInternalSkillJob(result: unknown): QueuedInternalSkillJob | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  if (record.sourceType !== 'internal') return null;
  const outputs = Array.isArray(record.outputs) ? record.outputs : [];
  for (const entry of outputs) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const output = entry as { tool?: unknown; output?: unknown };
    if (typeof output.tool !== 'string' || typeof output.output !== 'string') continue;
    const queue = findQueuedJobInText(output.output);
    if (!queue) continue;
    if (output.tool !== queue.tool) continue;
    return queue;
  }
  return null;
}

export class InternalSkillJobCancelledError extends Error {
  constructor(message = 'Device job polling was cancelled.') {
    super(message);
    this.name = 'InternalSkillJobCancelledError';
  }
}

export interface PollInternalSkillJobOptions {
  getJob: (jobId: string) => Promise<InternalSkillJob>;
  intervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  shouldStop?: () => boolean;
}

/** Poll an owner-scoped device job until it finishes, fails or times out. */
export async function pollInternalSkillJob(
  jobId: string,
  options: PollInternalSkillJobOptions,
): Promise<InternalSkillJob> {
  if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId)) {
    throw new Error('Device job id is invalid.');
  }
  const intervalMs = Math.max(1, options.intervalMs ?? 1500);
  const timeoutMs = Math.max(1, options.timeoutMs ?? 90_000);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const started = now();
  for (;;) {
    if (options.shouldStop?.()) throw new InternalSkillJobCancelledError();
    const job = await options.getJob(jobId);
    if (!job || typeof job !== 'object' || typeof job.status !== 'string') {
      throw new Error('Device job status response is invalid.');
    }
    if (job.status === 'completed' || job.status === 'failed') return job;
    if (job.status !== 'queued' && job.status !== 'running') {
      throw new Error('Device job status response is invalid.');
    }
    if (now() - started >= timeoutMs) {
      throw new Error('ডিভাইস কাজের ফল সময়মতো আসেনি। Badboy অ্যাপ খোলা রেখে আবার চেষ্টা করুন।');
    }
    await sleep(intervalMs);
  }
}

export interface MiniAppPreviewResult {
  previewHtml: string;
  previewTruncated: boolean;
  summary: string;
}

/** Extract the bounded HTML preview returned by a finished mini_app_run job. */
export function extractMiniAppPreview(job: Pick<InternalSkillJob, 'tool' | 'result'>): MiniAppPreviewResult | null {
  if (job.tool !== 'mini_app_run' || typeof job.result !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(job.result);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.previewHtml !== 'string' || record.previewHtml.length > MAX_PREVIEW_HTML_CHARS) return null;
  const summaryValue: Record<string, unknown> = { ...record };
  delete summaryValue.previewHtml;
  return {
    previewHtml: record.previewHtml,
    previewTruncated: record.previewTruncated === true,
    summary: JSON.stringify(summaryValue, null, 2),
  };
}

/** Render a completed device job result for the Capabilities result card. */
export function formatInternalSkillJobResult(job: Pick<InternalSkillJob, 'status' | 'result' | 'error' | 'tool'>): string {
  if (job.status === 'failed') return job.error?.trim() || 'ডিভাইসে কাজটি ব্যর্থ হয়েছে।';
  if (typeof job.result !== 'string') return '';
  const preview = extractMiniAppPreview(job);
  if (preview) return preview.summary;
  try {
    const parsed: unknown = JSON.parse(job.result);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record.text === 'string' && typeof record.url === 'string') return record.text;
      return JSON.stringify(record, null, 2);
    }
  } catch {
    // Plain-text device output.
  }
  return job.result;
}
