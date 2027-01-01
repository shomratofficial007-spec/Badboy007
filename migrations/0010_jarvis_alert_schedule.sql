-- Phase 2 follow-up: scheduled proactive alerts.
--
-- Adds one nullable column, `not_before`, to the Phase 1 alert queue
-- (0009_jarvis_state.sql). A pending alert is deliverable only when
-- `not_before IS NULL OR not_before <= now`:
--   - NULL (the default for every Phase 1 row) means "deliver immediately",
--     exactly as before this migration;
--   - a future timestamp means "scheduled" — GET /api/jarvis/alerts/pending
--     neither returns nor stamps it until the time arrives.
--
-- Used by time-scheduled reminders (POST /api/jarvis/reminders with `at`),
-- deadline alerts (POST /api/jarvis/alerts, kind `deadline_soon`, due 24h
-- before the deadline) and sponsor follow-ups (kind
-- `sponsor_reply_pending`, due at the Owner & user supplied `at`).
--
-- Additive only: no table rebuild, no data change, existing rows keep
-- `not_before = NULL` and behave exactly as they did under 0009.

ALTER TABLE jarvis_pending_alerts ADD COLUMN not_before TEXT;

CREATE INDEX IF NOT EXISTS idx_jarvis_pending_alerts_owner_not_before
  ON jarvis_pending_alerts (owner_id, not_before);
