-- Additive storage for Badboy's built-in internal skills.
--
-- internal_skill_settings: per-owner internal skill enable/disable toggles.
-- internal_skill_jobs: durable Worker <-> device bridge queue for device-only
--   internal tools (browser, sandboxed files, mini-apps, package inspection,
--   pet packs). Arguments/results are bounded in application code.
-- internal_workspace_files: Worker-side virtual file workspace (per-owner).
-- internal_dev_sessions: explicit-Owner-config session/worktree registry.
--
-- No credentials or provider secrets are stored in any of these tables.
CREATE TABLE IF NOT EXISTS internal_skill_settings (
  owner_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, skill_id)
);

CREATE TABLE IF NOT EXISTS internal_skill_jobs (
  job_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_internal_skill_jobs_owner_status_created
  ON internal_skill_jobs(owner_id, status, created_at ASC, job_id ASC);

CREATE TABLE IF NOT EXISTS internal_workspace_files (
  owner_id TEXT NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, path)
);

CREATE TABLE IF NOT EXISTS internal_dev_sessions (
  session_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  branch TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  workspace TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_internal_dev_sessions_owner_created
  ON internal_dev_sessions(owner_id, created_at DESC);

-- Allow the new first-party 'internal' source type in the existing
-- capabilities registry. SQLite cannot alter a CHECK constraint in place, so
-- the table is rebuilt while preserving every existing row and its index.
CREATE TABLE capabilities_internal_v2 (
  capability_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('connected', 'adapter', 'synthesized', 'internal')),
  spec TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

INSERT INTO capabilities_internal_v2
  (capability_id, owner_id, name, source_type, spec, status, created_at, last_used_at)
SELECT capability_id, owner_id, name, source_type, spec, status, created_at, last_used_at
FROM capabilities;

DROP TABLE capabilities;
ALTER TABLE capabilities_internal_v2 RENAME TO capabilities;
CREATE INDEX IF NOT EXISTS idx_capabilities_owner_created
  ON capabilities(owner_id, created_at DESC);
