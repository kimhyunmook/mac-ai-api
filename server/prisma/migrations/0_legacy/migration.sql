CREATE TABLE public._sqlx_migrations (
version bigint PRIMARY KEY, description text NOT NULL, installed_on timestamptz NOT NULL DEFAULT now(),
success boolean NOT NULL, checksum bytea NOT NULL, execution_time bigint NOT NULL);
CREATE SCHEMA IF NOT EXISTS mac_ai;

CREATE TABLE mac_ai.skills (
    name text PRIMARY KEY CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(name) <= 64),
    description text NOT NULL CHECK (length(description) BETWEEN 1 AND 1024),
    instructions text NOT NULL CHECK (length(instructions) BETWEEN 1 AND 24000),
    enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE mac_ai.skill_resources (
    skill_name text REFERENCES mac_ai.skills(name) ON DELETE CASCADE,
    path text CHECK (path ~ '^references/[a-z0-9-]+[.]md$'),
    content text NOT NULL CHECK (length(content) BETWEEN 1 AND 16000),
    PRIMARY KEY (skill_name, path)
);

CREATE TABLE mac_ai.tools (
    name text PRIMARY KEY CHECK (name ~ '^[a-zA-Z0-9_-]{1,64}$'),
    description text NOT NULL CHECK (length(description) BETWEEN 1 AND 4096),
    input_schema jsonb NOT NULL CHECK (
        jsonb_typeof(input_schema) = 'object'
        AND input_schema @> '{"type":"object"}'
    ),
    enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE mac_ai.skill_tools (
    skill_name text REFERENCES mac_ai.skills(name) ON DELETE CASCADE,
    tool_name text REFERENCES mac_ai.tools(name) ON DELETE CASCADE,
    PRIMARY KEY (skill_name, tool_name)
);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(1,'agent registry',true,decode('007ca5297c5b0b4876ade5cc602cbc47a62f4620678a87956e1377e3a78f1ba3784713e0a5d7a8c7d601d9d7e7648991','hex'),0);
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

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(2,'chat sessions',true,decode('d707cd05924baefa51e1b7076e43c35ba6847025687e1e9b136bdf1bf7deeeda58d4e473a01bc97961f1b51da70c8966','hex'),0);
CREATE TABLE mac_ai.model_catalog (
    tag text PRIMARY KEY CHECK (tag ~ '^[a-z0-9][a-z0-9.\-]*:[a-zA-Z0-9.\-]+$'),
    label text NOT NULL,
    category text NOT NULL CHECK (category IN ('coding', 'general', 'reasoning')),
    description text NOT NULL,
    download_gb numeric(6,1) NOT NULL CHECK (download_gb > 0),
    recommended_ram_gb integer NOT NULL CHECK (recommended_ram_gb > 0),
    source_url text NOT NULL,
    sort_order integer NOT NULL
);

CREATE TABLE mac_ai.model_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    active_tag text NOT NULL REFERENCES mac_ai.model_catalog(tag),
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO mac_ai.model_catalog
    (tag,label,category,description,download_gb,recommended_ram_gb,source_url,sort_order)
VALUES
('qwen3.5:4b','Qwen 3.5 4B','coding','빠른 코딩 질문과 로컬 도구 호출의 기본 모델',3.3,8,'https://ollama.com/library/qwen3.5',10),
('qwen3.5:9b','Qwen 3.5 9B','coding','코드 리뷰와 여러 단계의 수정 계획',6.6,16,'https://ollama.com/library/qwen3.5',20),
('qwen2.5-coder:7b','Qwen 2.5 Coder 7B','coding','코드 생성과 수정에 특화된 경량 모델',4.7,16,'https://ollama.com/library/qwen2.5-coder',30),
('gemma4:e4b','Gemma 4 E4B','general','로컬 코딩, 대화와 문서 이해',9.6,16,'https://ollama.com/library/gemma4',40),
('gemma4:e2b','Gemma 4 E2B','general','작은 모델로 빠르게 질의응답',7.2,16,'https://ollama.com/library/gemma4',50),
('qwen3:8b','Qwen 3 8B','general','다국어 채팅, 추론과 도구 호출',5.2,16,'https://ollama.com/library/qwen3',60),
('ministral-3:8b','Ministral 3 8B','general','로컬 다국어 대화와 코드 도움',6.0,16,'https://ollama.com/library/ministral-3',70),
('deepseek-r1:8b','DeepSeek R1 8B','reasoning','수학과 복잡한 문제를 단계적으로 분석',4.9,16,'https://ollama.com/library/deepseek-r1',80),
('qwen3.5:2b','Qwen 3.5 2B','general','짧은 질문과 빠른 응답',2.7,8,'https://ollama.com/library/qwen3.5',90),
('qwen3.5:0.8b','Qwen 3.5 0.8B','general','다운로드가 작은 빠른 테스트용 모델',1.2,8,'https://ollama.com/library/qwen3.5',100),
('qwen3:0.6b','Qwen 3 0.6B','general','메모리 사용량이 작은 스모크 테스트 모델',0.6,8,'https://ollama.com/library/qwen3',110),
('granite4:3b','Granite 4 3B','general','작은 크기의 문서 질의와 요약',1.9,8,'https://ollama.com/library/granite4',120),
('gemma4:12b','Gemma 4 12B','coding','더 큰 코딩·추론 모델',7.6,16,'https://ollama.com/library/gemma4',130),
('gpt-oss:20b','GPT-OSS 20B','reasoning','복잡한 추론과 도구 호출용 오픈 웨이트 모델',14.0,24,'https://ollama.com/library/gpt-oss',140),
('qwen3.8:27b','Qwen 3.8 27B','coding','코딩, 복합 작업과 긴 컨텍스트를 위한 최신 Qwen',18.0,24,'https://ollama.com/library/qwen3.8',150),
('qwen3.6:27b','Qwen 3.6 27B','coding','코딩과 도구 사용에 초점을 둔 대형 모델',18.0,24,'https://ollama.com/library/qwen3.6',160),
('qwen3-coder:30b','Qwen 3 Coder 30B','coding','긴 코드 베이스와 도구 사용에 특화',19.0,24,'https://ollama.com/library/qwen3-coder',170),
('glm-4.7-flash:latest','GLM 4.7 Flash','coding','코딩, 도구 호출과 추론을 위한 선택지',19.0,24,'https://ollama.com/library/glm-4.7-flash',180),
('devstral:24b','Devstral 24B','coding','코드 베이스 탐색과 변경 계획',14.0,24,'https://ollama.com/library/devstral',190),
('gemma4:26b','Gemma 4 26B','general','범용 코딩과 추론용 MoE 모델',18.0,24,'https://ollama.com/library/gemma4',200),
('qwen3-coder-next:latest','Qwen 3 Coder Next','coding','대용량 맥·워크스테이션을 위한 코딩 모델',52.0,64,'https://ollama.com/library/qwen3-coder-next',210);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(3,'model catalog',true,decode('dedeae1b9bcd67c70552243240a47769e41914a1f2372991eacd7ee9421d8b414be8ae5de44172497c2d8e9b8da1d003','hex'),0);
CREATE TABLE mac_ai.runtime_model_catalog (
    runtime text NOT NULL CHECK (runtime IN ('lm-studio','llama-cpp','mlx-lm')),
    model_id text NOT NULL,
    label text NOT NULL,
    format text NOT NULL CHECK (format IN ('GGUF','MLX','GGUF / MLX')),
    source_url text NOT NULL,
    sort_order integer NOT NULL,
    PRIMARY KEY (runtime, model_id)
);

INSERT INTO mac_ai.runtime_model_catalog (runtime,model_id,label,format,source_url,sort_order)
VALUES
('lm-studio','qwen/qwen3.5-4b','Qwen 3.5 4B','GGUF / MLX','https://lmstudio.ai/models/qwen3.5',10),
('lm-studio','qwen/qwen3.5-9b','Qwen 3.5 9B','GGUF / MLX','https://lmstudio.ai/models/qwen3.5',20),
('lm-studio','google/gemma-4-e4b','Gemma 4 E4B','GGUF / MLX','https://lmstudio.ai/models/gemma-4',30),
('llama-cpp','unsloth/Qwen3.5-4B-GGUF','Qwen 3.5 4B','GGUF','https://huggingface.co/unsloth/Qwen3.5-4B-GGUF',10),
('llama-cpp','unsloth/Qwen3.5-9B-GGUF','Qwen 3.5 9B','GGUF','https://huggingface.co/unsloth/Qwen3.5-9B-GGUF',20),
('llama-cpp','unsloth/gemma-4-E4B-it-GGUF','Gemma 4 E4B','GGUF','https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF',30),
('mlx-lm','mlx-community/Qwen3-4B-4bit','Qwen 3 4B','MLX','https://huggingface.co/mlx-community/Qwen3-4B-4bit',10),
('mlx-lm','mlx-community/Qwen3-8B-4bit','Qwen 3 8B','MLX','https://huggingface.co/mlx-community/Qwen3-8B-4bit',20),
('mlx-lm','mlx-community/Qwen2.5-Coder-7B-Instruct-4bit','Qwen 2.5 Coder 7B','MLX','https://huggingface.co/mlx-community/Qwen2.5-Coder-7B-Instruct-4bit',30);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(4,'runtime catalog',true,decode('b28d21fce4ff849ef6e437cd785116e1112eb30da9e6a5612d1809a0e45412f7a6aaef66a1468bfaf368c7ea4cad426a','hex'),0);
ALTER TABLE mac_ai.chat_sessions
    ADD COLUMN context_summary text,
    ADD COLUMN summary_through_turn_id bigint,
    ADD COLUMN context_updated_at timestamptz;

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(5,'session context',true,decode('cd4fefc0037b50a5dd664b7c41690ed7821fa65c6fff8902d2ece609433d93517e57883685abc5a147545d17740a8b8c','hex'),0);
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

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(6,'session directory',true,decode('ba668e8a0e8b57a17724450a358a6ef31aed4d2d8d43efdaa5396fa80d7fb6a03882b426e7bb6425c60f55e6107633ff','hex'),0);
CREATE TABLE mac_ai.datasets (
    id text PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mac_ai.dataset_versions (
    dataset_id text NOT NULL REFERENCES mac_ai.datasets(id),
    version integer NOT NULL CHECK(version>0),
    digest text NOT NULL,
    manifest jsonb NOT NULL,
    validation jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(dataset_id,version),
    UNIQUE(dataset_id,digest)
);
CREATE TABLE mac_ai.training_jobs (
    id text PRIMARY KEY,
    dataset_id text NOT NULL,
    dataset_version integer NOT NULL,
    model_id text NOT NULL,
    status text NOT NULL CHECK(status IN ('queued','running','cancelling','cancelled','succeeded','failed','interrupted')),
    config jsonb NOT NULL,
    metrics jsonb NOT NULL DEFAULT '{}',
    failure text,
    owner_pid integer,
    owner_started double precision,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    FOREIGN KEY(dataset_id,dataset_version) REFERENCES mac_ai.dataset_versions(dataset_id,version)
);
CREATE UNIQUE INDEX training_one_active_job ON mac_ai.training_jobs((true))
    WHERE status IN ('queued','running','cancelling');
CREATE TABLE mac_ai.trained_model_versions (
    id text PRIMARY KEY,
    job_id text NOT NULL UNIQUE REFERENCES mac_ai.training_jobs(id),
    base_model text NOT NULL,
    artifact_path text NOT NULL,
    metadata jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(7,'training platform',true,decode('79a8fdb30c976f95317dea87be85573e7811a3e25750213c714b10559481e8feca509429eaa04ee3a0c5638954a4e7ec','hex'),0);
ALTER TABLE mac_ai.chat_sessions
    ADD COLUMN session_memory_summary text,
    ADD COLUMN session_memory_version bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT session_memory_summary_size CHECK (octet_length(session_memory_summary) <= 1500);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(8,'session memory',true,decode('5165455e0fd7110a025480250974c0a7c7feb777ec427efb5812e2b8ebe93c6aaf8231a6611fb6e8add78ccaef8d4f48','hex'),0);
CREATE TABLE mac_ai.mcp_servers (
    id text PRIMARY KEY,
    transport text NOT NULL CHECK (transport IN ('stdio', 'http')),
    endpoint text,
    enabled boolean NOT NULL DEFAULT false,
    last_synced_at timestamptz,
    status text NOT NULL DEFAULT 'disconnected',
    CHECK ((transport = 'stdio' AND endpoint IS NULL) OR (transport = 'http' AND endpoint IS NOT NULL))
);

INSERT INTO mac_ai.mcp_servers(id, transport) VALUES ('filesystem','stdio');

ALTER TABLE mac_ai.tools
    ADD COLUMN mcp_server_id text REFERENCES mac_ai.mcp_servers(id),
    ADD COLUMN mcp_name text,
    ADD COLUMN output_schema jsonb,
    ADD COLUMN available boolean NOT NULL DEFAULT true,
    ADD COLUMN policy text NOT NULL DEFAULT 'builtin' CHECK (policy IN ('builtin','catalog','read','approved_write')),
    ADD COLUMN last_synced_at timestamptz,
    ADD UNIQUE (mcp_server_id, mcp_name);

CREATE TABLE mac_ai.mcp_tool_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    task_id uuid NOT NULL,
    tool_name text NOT NULL REFERENCES mac_ai.tools(name),
    status text NOT NULL,
    latency_ms double precision NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(9,'mcp registry',true,decode('f173c03c5dff5f6145d86bcbc85220004d5bcdcd6b34f8c3b5445032fcf7dce5a8559ddb445d5742f000bdc31f4b88bd','hex'),0);
ALTER TABLE mac_ai.dataset_versions ADD COLUMN source jsonb;

CREATE TABLE mac_ai.hf_import_jobs (
    id text PRIMARY KEY,
    repo text NOT NULL,
    revision text NOT NULL,
    license text,
    status text NOT NULL CHECK (status IN ('queued','downloading','processing','finalizing','succeeded','failed','cancelled','interrupted')),
    config jsonb NOT NULL,
    files jsonb NOT NULL,
    bytes_downloaded bigint NOT NULL DEFAULT 0,
    bytes_total bigint,
    stats jsonb,
    dataset_id text,
    dataset_version integer,
    owner_pid integer NOT NULL,
    owner_started double precision NOT NULL,
    failure text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    FOREIGN KEY (dataset_id, dataset_version) REFERENCES mac_ai.dataset_versions(dataset_id, version)
);

CREATE UNIQUE INDEX hf_one_active_import ON mac_ai.hf_import_jobs ((true))
WHERE status IN ('queued','downloading','processing','finalizing');

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(10,'huggingface imports',true,decode('b461945030b03a97d60704f7c281f6bc57a015da1372b1f6fbc66184e205d0bd0af6e133164046b855b808f7be43ff5d','hex'),0);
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

INSERT INTO public._sqlx_migrations(version,description,success,checksum,execution_time) VALUES(11,'chat embeddings',true,decode('1e517d01e6bc8f9ca130daabc887c06c792ca084d841d7327520e1a3ab8d683d4b32a557e3bd15eee388e2a00f52043a','hex'),0);
