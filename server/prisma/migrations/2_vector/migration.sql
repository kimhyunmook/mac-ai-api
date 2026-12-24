BEGIN;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
-- Keep the normalized real arrays and support each model's native dimension.
ALTER TABLE mac_ai.chat_embeddings ADD COLUMN embedding_vector public.vector GENERATED ALWAYS AS (embedding::public.vector) STORED;
ALTER TABLE mac_ai.knowledge_embeddings ADD COLUMN embedding_vector public.vector GENERATED ALWAYS AS (embedding::public.vector) STORED;
COMMIT;
