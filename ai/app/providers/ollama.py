import json

import httpx
from fastapi import HTTPException

from app.providers.usage import record_usage
from app.runtime import activity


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

    async def stream_chat(self, payload):
        """Assemble the native message before dispatching any tool. Ignore private thinking fields."""
        parts, calls = [], []
        count = 0
        try:
            async with self.client.stream("POST", "/api/chat", json={**payload, "stream": True}) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line.strip():
                        continue
                    frame = json.loads(line)
                    if not isinstance(frame, dict) or frame.get("error"):
                        raise ValueError("Invalid inference frame")
                    message = frame.get("message", {})
                    if not isinstance(message, dict):
                        raise ValueError("Invalid message")
                    text = message.get("content", "")
                    tools = message.get("tool_calls") or []
                    if not isinstance(text, str) or not isinstance(tools, list):
                        raise ValueError("Invalid message fields")
                    if text:
                        parts.append(text)
                        count += 1
                        if activity.public_answer.get() and not payload.get("tools") and "format" not in payload:
                            activity.report("delta", text=text)
                        elif count == 1 or count % 16 == 0:
                            activity.report("generating", chunks=count)
                    calls.extend(tools)
                    if frame.get("done") is True:
                        final = {"role": "assistant", "content": "".join(parts)}
                        if calls:
                            final["tool_calls"] = calls
                        return {**frame, "message": final}
                raise ValueError("Incomplete inference stream")
        except httpx.TimeoutException as error:
            raise HTTPException(504, "모델 응답 시간이 초과됐습니다.") from error
        except (httpx.HTTPError, ValueError) as error:
            raise HTTPException(502, "모델 응답을 끝까지 받지 못했습니다.") from error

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
            if activity.sink.get() and isinstance(self.ollama, Ollama):
                response = await self.ollama.stream_chat(payload)
            else:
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
