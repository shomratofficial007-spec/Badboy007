import type { D1Database } from './agentStorage.ts';
import {
  assertTerminalCommandAllowed,
  TerminalCommandPolicyError,
} from './terminalCommandPolicy.ts';

/**
 * Durable queue between the authenticated Worker and the phone's internal
 * terminal engine. The phone long-polls `/next`, executes the command via
 * its loopback-only http://127.0.0.1:3000/run endpoint, and posts the
 * bounded result back. Owner identity always comes from the verified
 * owner token in [[path]].ts, never from the request body.
 */
const MAX_BODY_CHARS = 200_000;
const MAX_COMMAND_CHARS = 4000;
const MAX_OUTPUT_CHARS = 70_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

type TerminalJobRow = {
  job_id: string;
  owner_id: string;
  command: string;
  cwd: string | null;
  timeout_ms: number;
  status: string;
  exit_code: number | null;
  signal: string | null;
  stdout: string | null;
  stderr: string | null;
  truncated: number;
  created_at: string;
  updated_at: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    },
  });
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  const contentType = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return json({ error: 'Expected application/json.' }, 415);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return json({ error: 'Request body too large.' }, 413);
  let parsed: unknown;
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return json({ error: 'JSON object body required.' }, 400);
  }
  return parsed as Record<string, unknown>;
}

function clampTimeoutMs(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.floor(parsed), MAX_TIMEOUT_MS);
}

function boundedString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export interface CreatedTerminalJob {
  id: string;
  timeoutMs: number;
  cwd: string | null;
}

export async function createTerminalJob(
  db: D1Database,
  ownerId: string,
  input: { command: string; cwd?: string | null; timeoutMs?: number },
): Promise<CreatedTerminalJob> {
  assertTerminalCommandAllowed(input.command);
  const now = new Date().toISOString();
  const jobIdValue = crypto.randomUUID();
  const cwd = typeof input.cwd === 'string' && input.cwd.trim() ? input.cwd.trim().slice(0, 200) : null;
  const timeoutMs = clampTimeoutMs(input.timeoutMs);
  await db.prepare(
    `INSERT INTO terminal_jobs (job_id, owner_id, command, cwd, timeout_ms, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
  ).bind(jobIdValue, ownerId, input.command, cwd, timeoutMs, now, now).run();
  return { id: jobIdValue, timeoutMs, cwd };
}

export interface TerminalJobView {
  id: string;
  command: string;
  cwd: string | null;
  timeoutMs: number;
  status: string;
  exitCode: number | null;
  signal: string | null;
  stdout: string | null;
  stderr: string | null;
  truncated: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function getTerminalJob(
  db: D1Database,
  ownerId: string,
  jobId: string,
): Promise<TerminalJobView | null> {
  const job = await db.prepare(
    `SELECT job_id, owner_id, command, cwd, timeout_ms, status, exit_code, signal, stdout, stderr, truncated, created_at, updated_at
     FROM terminal_jobs
     WHERE job_id = ? AND owner_id = ?
     LIMIT 1`,
  ).bind(jobId, ownerId).first<TerminalJobRow>();
  if (!job) return null;
  return {
    id: job.job_id,
    command: job.command,
    cwd: job.cwd,
    timeoutMs: job.timeout_ms,
    status: job.status,
    exitCode: job.exit_code,
    signal: job.signal,
    stdout: job.stdout,
    stderr: job.stderr,
    truncated: job.truncated === 1,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
  };
}

export async function handleTerminalJobRequest(
  request: Request,
  pathname: string,
  db: D1Database | undefined,
  ownerId: string,
): Promise<Response> {
  if (!db) return json({ error: 'Terminal job storage is unavailable.' }, 503);
  if (!ownerId) return json({ error: 'Owner authentication required.' }, 401);

  const now = new Date().toISOString();
  const segments = pathname.split('/').filter(Boolean); // api, terminal, jobs, ...
  const jobId = segments.length > 3 ? decodeURIComponent(segments[3]) : null;
  const action = segments.length > 3 ? segments[4] : null;

  try {
    if (request.method === 'POST' && pathname === '/api/terminal/jobs') {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const command = typeof body.command === 'string' ? body.command.trim() : '';
      if (!command || command.length > MAX_COMMAND_CHARS) {
        return json({ error: 'A command of 1-4000 characters is required.' }, 400);
      }
      const created = await createTerminalJob(db, ownerId, {
        command,
        cwd: typeof body.cwd === 'string' ? body.cwd : null,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      });
      return json({ id: created.id, status: 'queued', timeoutMs: created.timeoutMs, cwd: created.cwd }, 201);
    }

    if (request.method === 'GET' && pathname === '/api/terminal/jobs/next') {
      const job = await db.prepare(
        `SELECT job_id, owner_id, command, cwd, timeout_ms, status, exit_code, signal, stdout, stderr, truncated, created_at, updated_at
         FROM terminal_jobs
         WHERE owner_id = ? AND status = 'queued'
         ORDER BY created_at ASC, job_id ASC
         LIMIT 1`,
      ).bind(ownerId).first<TerminalJobRow>();
      if (!job) return json({ job: null });
      const claimed = await db.prepare(
        `UPDATE terminal_jobs SET status = 'running', updated_at = ?
         WHERE job_id = ? AND owner_id = ? AND status = 'queued'`,
      ).bind(now, job.job_id, ownerId).run();
      if (!claimed.meta || claimed.meta.changes !== 1) return json({ job: null });
      return json({
        job: {
          id: job.job_id,
          command: job.command,
          cwd: job.cwd,
          timeoutMs: job.timeout_ms,
          status: 'running',
        },
      });
    }

    if (request.method === 'POST' && jobId && action === 'result') {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const existing = await db.prepare(
        `SELECT job_id, status FROM terminal_jobs WHERE job_id = ? AND owner_id = ? LIMIT 1`,
      ).bind(jobId, ownerId).first<{ job_id: string; status: string }>();
      if (!existing) return json({ error: 'Terminal job not found.' }, 404);
      if (existing.status === 'completed' || existing.status === 'failed') {
        return json({ error: 'Terminal job already finished.', status: existing.status }, 409);
      }
      const exitCode = typeof body.exitCode === 'number' && Number.isFinite(body.exitCode)
        ? Math.trunc(body.exitCode)
        : null;
      const status = exitCode === 0 ? 'completed' : 'failed';
      await db.prepare(
        `UPDATE terminal_jobs
         SET status = ?, exit_code = ?, signal = ?, stdout = ?, stderr = ?, truncated = ?, updated_at = ?
         WHERE job_id = ? AND owner_id = ?`,
      ).bind(
        status,
        exitCode,
        typeof body.signal === 'string' && body.signal ? body.signal.slice(0, 32) : null,
        boundedString(body.stdout, MAX_OUTPUT_CHARS),
        boundedString(body.stderr, MAX_OUTPUT_CHARS),
        body.truncated === true ? 1 : 0,
        now,
        jobId,
        ownerId,
      ).run();
      return json({ id: jobId, status });
    }

    if (request.method === 'GET' && jobId && !action) {
      const job = await getTerminalJob(db, ownerId, jobId);
      if (!job) return json({ error: 'Terminal job not found.' }, 404);
      return json({ job });
    }
  } catch (error) {
    if (error instanceof TerminalCommandPolicyError) {
      return json({ error: error.message }, 400);
    }
    return json({ error: 'Terminal job storage could not be read or updated.' }, 503);
  }

  return json({ error: 'Endpoint not found.' }, 404);
}
