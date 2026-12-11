-- Optional "Connect with GitHub" (OAuth) storage.
-- access tokens are stored AES-GCM encrypted with TOKEN_ENCRYPTION_KEY
-- (Worker secret); plaintext tokens are never written to D1 or logs.
-- The existing phone SecureStore PAT flow remains available as a fallback.
CREATE TABLE IF NOT EXISTS github_oauth_states (
  state TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_states_expires
  ON github_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS github_connections (
  owner_id TEXT PRIMARY KEY,
  github_login TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  scopes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
