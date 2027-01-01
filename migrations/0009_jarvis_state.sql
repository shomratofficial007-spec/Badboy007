-- Phase 1: Jarvis all-in-one autonomous assistant state.
--
-- Schema only: this migration creates tables and indexes and inserts no rows.
-- A missing `jarvis_state` row means the default "off" state (read in code),
-- so no owner gets proactive behaviour until they turn Jarvis on themselves.
--
-- `mode` mirrors the Jarvis bubble visuals:
--   off      - Jarvis is not running (no briefings, no proactive alerts)
--   ambient  - idle, listening for context, ready to help
--   listening- actively hearing / waiting for the Owner & user
--   working  - executing an orchestrated task
--   alert    - a proactive alert is being delivered
--   quiet    - Jarvis stays silent: briefing/alert jobs must not speak

CREATE TABLE IF NOT EXISTS jarvis_state (
  owner_id TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL DEFAULT 'off'
    CHECK (mode IN ('off', 'ambient', 'listening', 'working', 'alert', 'quiet')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Proactive routines (Phase 1 ships the table; the cron handler only reads
-- `briefing` routines until routines are managed from the app).
CREATE TABLE IF NOT EXISTS jarvis_routines (
  routine_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'briefing'
    CHECK (kind IN ('briefing', 'alert')),
  schedule TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_jarvis_state_mode ON jarvis_state (mode);
CREATE INDEX IF NOT EXISTS idx_jarvis_routines_owner_active ON jarvis_routines (owner_id, active);

-- Proactive deliveries written by the Worker cron and read by the Jarvis
-- bubble (GET /api/jarvis/briefing). `source_ref` is the cron's dedup key:
-- one briefing per hour and one alert per failed terminal job, so the UNIQUE
-- index keeps repeated runs from duplicating a delivery.
CREATE TABLE IF NOT EXISTS jarvis_deliveries (
  delivery_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('briefing', 'alert')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  mode TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at TEXT,
  UNIQUE (owner_id, source_ref)
);

CREATE INDEX IF NOT EXISTS idx_jarvis_deliveries_owner_unread
  ON jarvis_deliveries (owner_id, read_at, created_at);

-- ---------------------------------------------------------------------------
-- Owner-specified additions (2027-01-01): proactive alert queue and the
-- confirmed-commitments flag. Still schema only: no INSERT and no UPDATE of
-- data rows anywhere in this file.
-- ---------------------------------------------------------------------------

-- Pending proactive alerts for one owner.
-- Lifecycle: created with delivered_at NULL
--   -> GET  /api/jarvis/alerts/pending        sets delivered_at (a read delivers it)
--   -> POST /api/jarvis/alerts/<id>/dismiss   sets dismissed_at
-- `kind` is plain TEXT without a CHECK, exactly as specified by the Owner;
-- the Worker only ever writes these documented values:
--   briefing | deadline_soon | sponsor_reply_pending | skill_job_failed | reminder
CREATE TABLE IF NOT EXISTS jarvis_pending_alerts (
  alert_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  dismissed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jarvis_pending_alerts_owner_delivered
  ON jarvis_pending_alerts (owner_id, delivered_at);

CREATE INDEX IF NOT EXISTS idx_jarvis_pending_alerts_owner_created
  ON jarvis_pending_alerts (owner_id, created_at);

-- Confirmed commitments: 0 = ordinary project memory (the default, so no
-- existing memory is silently promoted), 1 = a commitment the Owner & user
-- explicitly confirmed through Jarvis. Only ALTER, no data change.
-- SQLite's ADD COLUMN has no IF NOT EXISTS; this file is applied exactly once.
ALTER TABLE agent_project_memory ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;

