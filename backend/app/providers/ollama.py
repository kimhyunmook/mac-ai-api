import httpx
from fastapi import HTTPException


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
