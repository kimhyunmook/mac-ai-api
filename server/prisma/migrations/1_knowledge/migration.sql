BEGIN;
ALTER TABLE mac_ai.chat_embeddings ADD COLUMN embedding_kind text NOT NULL
    DEFAULT 'chat' CHECK (embedding_kind='chat');

CREATE TABLE mac_ai.knowledge_documents (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
    content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 262144),
    filename text,
    enabled boolean NOT NULL,
    revision bigint NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mac_ai.knowledge_embeddings (
    embedding_kind text NOT NULL DEFAULT 'knowledge' CHECK (embedding_kind='knowledge'),
    document_id bigint NOT NULL REFERENCES mac_ai.knowledge_documents(id) ON DELETE CASCADE,
    revision bigint NOT NULL,
    model_key text NOT NULL,
    start_char integer NOT NULL CHECK (start_char>=0),
    end_char integer NOT NULL CHECK (end_char>start_char),
    last_chunk boolean NOT NULL,
    embedding real[] NOT NULL CHECK (cardinality(embedding)>0),
    PRIMARY KEY (document_id,revision,model_key,start_char)
);
CREATE INDEX knowledge_completed ON mac_ai.knowledge_embeddings(model_key,document_id,revision) WHERE last_chunk;

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(12,'knowledge',true,decode('ea14b7647634c842151a9a0550803e65b568525bac5f9a7ed82482bfb7385db327171176e3c632bc61d0d9f3724bc6ce','hex'),0);
COMMIT;
