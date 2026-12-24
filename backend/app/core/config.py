import sys
from pathlib import Path

from pydantic import BaseModel, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def resources() -> Path:
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[3]))


class ExternalMcp(BaseModel):
    url: str
    read_tools: set[str] = Field(default_factory=set)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", extra="ignore", hide_input_in_errors=True)
    ai_api_key: str
    ai_api_port: int = Field(default=8080, ge=1, le=65535)
    service_url: str | None = None
    service_token: str | None = None
    ollama_model: str = "qwen3.5:4b"
    ai_context_tokens: int = Field(default=65536, ge=2048, le=262144)
    ai_max_output_tokens: int = Field(default=8192, ge=256, le=65536)
    ai_tool_rounds: int = Field(default=15, ge=1, le=64)
    ai_tool_calls: int = Field(default=32, ge=1, le=192)
    ai_agent_timeout_seconds: int = Field(default=600, ge=1, le=3600)
    ai_tool_timeout_seconds: int = Field(default=10, ge=1, le=120)
    ai_request_timeout_seconds: int = Field(default=600, ge=30, le=3600)
    ai_model_ram_gb: int = Field(default=16, ge=1)
    desktop_parent_pid: int | None = Field(default=None, ge=1)
    desktop_workspace_token: str | None = None
    ai_data_dir: Path = Path.home() / "Library/Application Support/local.mac-ai.desktop/data"
    ai_lm_studio_port: int = Field(default=1234, ge=1, le=65535)
    ai_llama_cpp_port: int = Field(default=8083, ge=1, le=65535)
    ai_mlx_lm_port: int = Field(default=8084, ge=1, le=65535)
    mcp_external_servers: dict[str, ExternalMcp] = Field(default_factory=dict)
    huggingface_api_key: SecretStr | None = None
    hf_download_max_bytes: int = Field(default=512 * 1024**2, ge=1024**2, le=20 * 1024**3)
    ai_training_enabled: bool = False
    ai_training_python: Path | None = None
    ai_training_model_dir: Path | None = None

    @field_validator("ai_api_key")
    @classmethod
    def valid_key(cls, value: str) -> str:
        if len(value) < 32 or not all(33 <= ord(c) <= 126 for c in value):
            raise ValueError("AI_API_KEY must contain at least 32 printable ASCII characters")
        return value

    def output_tokens(self, context: int) -> int:
        return min(self.ai_max_output_tokens, context // 4)
