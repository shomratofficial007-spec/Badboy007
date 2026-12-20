-- Universal Capability Layer registry: Connected MCP, Adapter, and
-- Synthesized declarative skills. Owner-scoped; specs are declarative JSON
-- only and never contain credentials or executable code.
CREATE TABLE IF NOT EXISTS capabilities (
  capability_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('connected', 'adapter', 'synthesized')),
  spec TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_capabilities_owner_created
  ON capabilities(owner_id, created_at DESC);
