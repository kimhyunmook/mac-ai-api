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
