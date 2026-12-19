import assert from "node:assert/strict";
import test from "node:test";
import { handleTerminalJobRequest } from "./terminalJobs.ts";
import type { D1Database, D1PreparedStatement } from "./agentStorage.ts";

type Row = {
  job_id: string; owner_id: string; command: string; cwd: string | null;
  timeout_ms: number; status: string; exit_code: number | null; signal: string | null;
  stdout: string | null; stderr: string | null; truncated: number;
  created_at: string; updated_at: string;
};

class TerminalJobsD1 implements D1Database {
  rows = new Map<string, Row>();
  sql = "";
  prepare(sql: string): D1PreparedStatement {
    this.sql = sql;
    let values: unknown[] = [];
    const statement = {
      bind: (...next: unknown[]) => { values = next; return statement; },
      first: async <T = Record<string, unknown>>() => {
        if (sql.includes("status = 'queued'")) {
          const queued = [...this.rows.values()]
            .filter((row) => row.owner_id === values[0] && row.status === 'queued')
            .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.job_id.localeCompare(b.job_id));
          return (queued[0] ?? null) as T | null;
        }
        if (sql.includes("SELECT job_id, status")) {
          const row = this.rows.get(String(values[0]));
          return (row && row.owner_id === values[1]
            ? { job_id: row.job_id, status: row.status }
            : null) as T | null;
        }
        const row = this.rows.get(String(values[0]));
        return (row && row.owner_id === values[1] ? { ...row } : null) as T | null;
      },
      all: async () => ({ success: true, results: [] }),
      run: async () => {
        if (sql.startsWith("INSERT INTO terminal_jobs")) {
          const [job_id, owner_id, command, cwd, timeout_ms, created_at, updated_at] = values as [
            string, string, string, string | null, number, string, string,
          ];
          this.rows.set(job_id, {
            job_id, owner_id, command, cwd, timeout_ms, status: 'queued',
            exit_code: null, signal: null, stdout: null, stderr: null, truncated: 0,
            created_at, updated_at,
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (sql.includes("status = 'running'")) {
          const row = this.rows.get(String(values[1]));
          if (!row || row.owner_id !== values[2] || row.status !== 'queued') {
            return { success: true, meta: { changes: 0 } };
          }
          row.status = 'running';
          row.updated_at = String(values[0]);
          return { success: true, meta: { changes: 1 } };
        }
        const row = this.rows.get(String(values[7]));
        if (!row || row.owner_id !== values[8]) return { success: true, meta: { changes: 0 } };
        row.status = String(values[0]);
        row.exit_code = values[1] as number | null;
        row.signal = values[2] as string | null;
        row.stdout = values[3] as string;
        row.stderr = values[4] as string;
        row.truncated = values[5] as number;
        row.updated_at = String(values[6]);
        return { success: true, meta: { changes: 1 } };
      },
    };
    return statement as unknown as D1PreparedStatement;
  }
}

function request(path: string, init?: RequestInit): Request {
  return new Request(`https://worker.example${path}`, init);
}

function post(path: string, body: unknown): Request {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('queue, claim, result and read-back flow is owner scoped', async () => {
  const db = new TerminalJobsD1();
  const created = await handleTerminalJobRequest(
    post('/api/terminal/jobs', { command: 'echo hello', timeoutMs: 5000 }),
    '/api/terminal/jobs', db, 'owner-a',
  );
  assert.equal(created.status, 201);
  const { id } = await created.json() as { id: string };
  assert.match(id, /^[0-9a-f-]{36}$/i);

  const otherOwner = await handleTerminalJobRequest(
    request(`/api/terminal/jobs/${id}`), `/api/terminal/jobs/${id}`, db, 'owner-b',
  );
  assert.equal(otherOwner.status, 404);

  const next = await handleTerminalJobRequest(
    request('/api/terminal/jobs/next'), '/api/terminal/jobs/next', db, 'owner-a',
  );
  assert.equal(next.status, 200);
  assert.deepEqual(await next.json(), {
    job: { id, command: 'echo hello', cwd: null, timeoutMs: 5000, status: 'running' },
  });

  const empty = await handleTerminalJobRequest(
    request('/api/terminal/jobs/next'), '/api/terminal/jobs/next', db, 'owner-a',
  );
  assert.deepEqual(await empty.json(), { job: null });

  const result = await handleTerminalJobRequest(
    post(`/api/terminal/jobs/${id}/result`, { exitCode: 0, stdout: 'hello\n', stderr: '', truncated: false }),
    `/api/terminal/jobs/${id}/result`, db, 'owner-a',
  );
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { id, status: 'completed' });

  const duplicate = await handleTerminalJobRequest(
    post(`/api/terminal/jobs/${id}/result`, { exitCode: 0, stdout: 'again' }),
    `/api/terminal/jobs/${id}/result`, db, 'owner-a',
  );
  assert.equal(duplicate.status, 409);

  const readBack = await handleTerminalJobRequest(
    request(`/api/terminal/jobs/${id}`), `/api/terminal/jobs/${id}`, db, 'owner-a',
  );
  const body = await readBack.json() as { job: { status: string; stdout: string; exitCode: number } };
  assert.equal(body.job.status, 'completed');
  assert.equal(body.job.stdout, 'hello\n');
  assert.equal(body.job.exitCode, 0);
});

test('validates commands, content type, storage and owner', async () => {
  const db = new TerminalJobsD1();
  assert.equal((await handleTerminalJobRequest(post('/api/terminal/jobs', { command: '  ' }), '/api/terminal/jobs', db, 'owner-a')).status, 400);
  assert.equal((await handleTerminalJobRequest(post('/api/terminal/jobs', { command: 'x'.repeat(4001) }), '/api/terminal/jobs', db, 'owner-a')).status, 400);
  assert.equal((await handleTerminalJobRequest(post('/api/terminal/jobs', '{broken'), '/api/terminal/jobs', db, 'owner-a')).status, 400);
  assert.equal((await handleTerminalJobRequest(
    request('/api/terminal/jobs', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'echo hi' }),
    '/api/terminal/jobs', db, 'owner-a',
  )).status, 415);
  assert.equal((await handleTerminalJobRequest(post('/api/terminal/jobs', { command: 'echo hi' }), '/api/terminal/jobs', undefined, 'owner-a')).status, 503);
  assert.equal((await handleTerminalJobRequest(post('/api/terminal/jobs', { command: 'echo hi' }), '/api/terminal/jobs', db, '')).status, 401);
  assert.equal(db.rows.size, 0);
});

test('rejects dangerous or policy-violating commands before queueing or storage', async () => {
  const db = new TerminalJobsD1();
  for (const command of [
    'rm -rf /',
    'echo hi; rm -rf /',
    'cat /etc/passwd',
    'npm install evil-package',
    'git push origin main',
    'node -e "1+1"',
    'find . -exec rm {} +',
  ]) {
    const response = await handleTerminalJobRequest(
      post('/api/terminal/jobs', { command }),
      '/api/terminal/jobs', db, 'owner-a',
    );
    assert.equal(response.status, 400, `expected 400 for ${command}`);
    const body = await response.json() as { error: string };
    assert.match(body.error, /terminal security policy/);
  }
  assert.equal(db.rows.size, 0);
});

test('timeout is clamped and nonzero exits finish as failed', async () => {
  const db = new TerminalJobsD1();
  const created = await handleTerminalJobRequest(
    post('/api/terminal/jobs', { command: 'false', timeoutMs: 999999 }),
    '/api/terminal/jobs', db, 'owner-a',
  );
  const { id } = await created.json() as { id: string };
  assert.equal(db.rows.get(id)?.timeout_ms, 120000);
  await handleTerminalJobRequest(request('/api/terminal/jobs/next'), '/api/terminal/jobs/next', db, 'owner-a');
  const result = await handleTerminalJobRequest(
    post(`/api/terminal/jobs/${id}/result`, { exitCode: 1, stderr: 'boom' }),
    `/api/terminal/jobs/${id}/result`, db, 'owner-a',
  );
  assert.deepEqual(await result.json(), { id, status: 'failed' });
});
