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
