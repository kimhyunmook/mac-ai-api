ALTER TABLE mac_ai.chat_sessions
    ADD COLUMN context_summary text,
    ADD COLUMN summary_through_turn_id bigint,
    ADD COLUMN context_updated_at timestamptz;
