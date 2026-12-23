CREATE TABLE mac_ai.embedding_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    active_tag text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO mac_ai.embedding_settings(active_tag) VALUES ('qwen3-embedding:4b');

-- Character offsets into immutable messages avoid copying chat text.
CREATE TABLE mac_ai.chat_embeddings (
    model_key text NOT NULL,
    turn_id bigint NOT NULL,
    role text NOT NULL,
    start_char integer NOT NULL CHECK (start_char >= 0),
    end_char integer NOT NULL CHECK (end_char > start_char),
    last_chunk boolean NOT NULL,
    embedding real[] NOT NULL CHECK (cardinality(embedding)>0),
    PRIMARY KEY (model_key,turn_id,role,start_char),
    FOREIGN KEY (turn_id,role) REFERENCES mac_ai.chat_messages(turn_id,role) ON DELETE CASCADE
);
CREATE INDEX chat_embeddings_message ON mac_ai.chat_embeddings(turn_id,role);
CREATE INDEX chat_embeddings_completed ON mac_ai.chat_embeddings(model_key,turn_id,role) WHERE last_chunk;
