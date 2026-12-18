import httpx
from fastapi import HTTPException

from app.providers.usage import record_usage


class Ollama:
    def __init__(self, settings, transport=None):
        self.settings = settings
        self.client = httpx.AsyncClient(
            base_url="http://127.0.0.1:11434",
            trust_env=False,
            headers={"Accept-Encoding": "identity"},
            follow_redirects=False,
            timeout=httpx.Timeout(settings.ai_request_timeout_seconds, connect=3),
            transport=transport,
        )

    async def close(self):
        await self.client.aclose()

    async def json(self, path, body=None):
        try:
            response = await self.client.get(path) if body is None else await self.client.post(path, json=body)
            response.raise_for_status()
            return response.json()
        except httpx.TimeoutException as error:
            raise HTTPException(504, "Ollama request timed out") from error
        except (httpx.HTTPError, ValueError) as error:
            raise HTTPException(502, "Ollama request failed") from error

    async def supports_tools(self, model):
        return "tools" in (await self.json("/api/show", {"model": model})).get("capabilities", [])

    async def installed(self):
        return [entry["name"] for entry in (await self.json("/api/tags")).get("models", [])]


def thinking(model):
    return "low" if model.startswith("gpt-oss:") else False


class OllamaInference:
    def __init__(self, ollama):
        self.ollama = ollama

    async def supports_tools(self, model):
        return await self.ollama.supports_tools(model)

    async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
        payload = {
            "model": model,
            "messages": messages,
            "stream": False,
            "think": False if schema is not None else thinking(model),
            "options": {"num_ctx": context, "num_predict": output_tokens},
        }
        if tools:
            payload["tools"] = tools
        if schema is not None:
            payload["format"] = schema
            payload["options"]["temperature"] = 0
        try:
            response = await self.ollama.json("/api/chat", payload)
        except HTTPException:
            record_usage(None, None)
            raise
        if isinstance(response, dict):
            record_usage(response.get("prompt_eval_count"), response.get("eval_count"))
        else:
            record_usage(None, None)
        message = response.get("message") if isinstance(response, dict) else None
        message = dict(message) if isinstance(message, dict) else {}
        if isinstance(response, dict) and isinstance(response.get("done_reason"), str):
            message["_done_reason"] = response["done_reason"]
        return message
