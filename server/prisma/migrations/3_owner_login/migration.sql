BEGIN;
CREATE TABLE mac_ai.local_owner (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE TABLE mac_ai.login_sessions (
  digest TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL DEFAULT 1 REFERENCES mac_ai.local_owner(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX login_sessions_expires_at_idx ON mac_ai.login_sessions(expires_at);
COMMIT;
