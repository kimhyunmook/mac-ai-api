BEGIN;
-- Existing conversations have no verified owner. Keep them private.
ALTER TABLE mac_ai.chat_sessions ADD COLUMN owner_id INTEGER
  REFERENCES mac_ai.local_owner(id) ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX chat_sessions_owner_updated ON mac_ai.chat_sessions(owner_id, updated_at DESC, id DESC);
COMMIT;
