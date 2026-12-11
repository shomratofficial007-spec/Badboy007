-- Owner-scoped queue for commands executed by the phone's internal terminal engine.
-- The Worker can never reach the phone directly; the app polls for the next job,
-- runs it against the loopback-only local endpoint, and posts the result back here.
CREATE TABLE IF NOT EXISTS terminal_jobs (
  job_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  command TEXT NOT NULL,
  cwd TEXT,
  timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 120000),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  exit_code INTEGER,
  signal TEXT,
  stdout TEXT,
  stderr TEXT,
  truncated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_terminal_jobs_owner_status_created
  ON terminal_jobs(owner_id, status, created_at ASC, job_id ASC);
