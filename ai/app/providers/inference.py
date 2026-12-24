from typing import Protocol


class InferenceProvider(Protocol):
    async def supports_tools(self, model: str) -> bool: ...

    async def complete(
        self,
        model: str,
        messages: list[dict],
        *,
        context: int,
        output_tokens: int,
        tools: list[dict] | None = None,
        schema: dict | None = None,
    ) -> dict:
        """Return an assistant message with optional function tool calls."""
        ...
