from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services.context import SESSION_MEMORY_BYTES


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1)


class AgentRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    skill: str | None = None
    auto_skill: bool = False
    mcp_write_approved: bool = False
    model: str | None = None
    context_summary: str | None = Field(default=None, max_length=32000)
    session_memory: str | None = Field(default=None, max_length=SESSION_MEMORY_BYTES)
    num_ctx: int | None = Field(default=None, ge=2048, le=262144)
    workspace: dict | None = None
    messages: list[Message] = Field(min_length=1)

    @model_validator(mode="after")
    def final_user(self):
        if self.messages[-1].role != "user" or any(not m.content.strip() for m in self.messages):
            raise ValueError("Supply messages ending with a nonempty user message")
        return self
