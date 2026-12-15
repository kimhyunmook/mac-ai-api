ALTER TABLE mac_ai.chat_sessions
    ADD COLUMN dir text CHECK (dir IS NULL OR (left(dir, 1) = '/' AND octet_length(dir) <= 4096));

CREATE INDEX chat_sessions_dir_updated
    ON mac_ai.chat_sessions (dir, updated_at DESC, id DESC);

-- A session and its summary always belong to the directory chosen at creation.
CREATE FUNCTION mac_ai.keep_session_directory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.dir IS DISTINCT FROM OLD.dir THEN
        RAISE EXCEPTION 'Session directory is immutable';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER chat_session_directory_immutable
    BEFORE UPDATE OF dir ON mac_ai.chat_sessions
    FOR EACH ROW EXECUTE FUNCTION mac_ai.keep_session_directory();

-- Expose directory on every message without duplicating mutable relationship data.
CREATE VIEW mac_ai.chat_message_history AS
SELECT s.dir, s.id AS session_id, s.title AS session_title,
       t.id AS turn_id, t.endpoint, t.status AS turn_status, t.created_at,
       m.role, m.content, m.references_read
FROM mac_ai.chat_messages m
JOIN mac_ai.chat_turns t ON t.id = m.turn_id
JOIN mac_ai.chat_sessions s ON s.id = t.session_id;
