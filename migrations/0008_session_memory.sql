ALTER TABLE mac_ai.chat_sessions
    ADD COLUMN session_memory_summary text,
    ADD COLUMN session_memory_version bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT session_memory_summary_size CHECK (octet_length(session_memory_summary) <= 1500);
