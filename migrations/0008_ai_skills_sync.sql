-- Additive metadata for internal skills discovery/sync.
-- Does NOT replace internal_skill_settings (enable/disable remains there).
-- No secrets, no credential URLs, no keys. Schema-only: no INSERT statements.

CREATE TABLE IF NOT EXISTS ai_skills (
  skill_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  preferred_source TEXT NOT NULL DEFAULT 'internal'
    CHECK (preferred_source IN ('internal', 'connected', 'adapter', 'synthesized')),
  allowed_sources TEXT NOT NULL,             -- JSON array string
  risk TEXT NOT NULL,
  approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0, 1)),
  configured INTEGER NOT NULL DEFAULT 0 CHECK (configured IN (0, 1)),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, owner_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_skills_owner_updated
  ON ai_skills(owner_id, updated_at DESC);

-- Optional additive audit table for future run history (no secrets).
CREATE TABLE IF NOT EXISTS ai_skill_runs (
  run_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_skill_runs_owner_created
  ON ai_skill_runs(owner_id, created_at DESC);
