CREATE TABLE mac_ai.chat_sessions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title text NOT NULL DEFAULT '새 대화',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mac_ai.chat_turns (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id bigint NOT NULL REFERENCES mac_ai.chat_sessions(id) ON DELETE CASCADE,
    endpoint text NOT NULL CHECK (endpoint IN ('/api/chat', '/api/agent/chat')),
    request_body jsonb NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
    http_status integer CHECK (http_status BETWEEN 100 AND 599),
    content_type text,
    response_body text,
    failure text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    UNIQUE (session_id, id)
);

CREATE UNIQUE INDEX chat_one_pending_turn ON mac_ai.chat_turns (session_id)
WHERE status = 'pending';

CREATE TABLE mac_ai.chat_messages (
    turn_id bigint NOT NULL REFERENCES mac_ai.chat_turns(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    references_read jsonb NOT NULL DEFAULT '[]',
    PRIMARY KEY (turn_id, role)
);
