-- Phase 2: proactive notification delivery, dedupe, deadlines, push tokens.
-- Schema only — no INSERT / no data mutation.
-- Additive only so PR #266 auto-migrate workflow can apply safely.
-- Numbered 0011 because 0010_jarvis_alert_schedule.sql already landed on main.

ALTER TABLE agent_project_memory ADD COLUMN deadline_at TEXT;

ALTER TABLE jarvis_pending_alerts ADD COLUMN dedupe_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_alert_dedupe
  ON jarvis_pending_alerts (owner_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS jarvis_push_tokens (
  owner_id TEXT NOT NULL,
  token TEXT NOT NULL,
  platform TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, token)
);

CREATE INDEX IF NOT EXISTS idx_jarvis_push_tokens_owner
  ON jarvis_push_tokens (owner_id);

ALTER TABLE jarvis_routines ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}';
