from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.services.models import Models


@pytest.mark.asyncio
async def test_download_then_activate():
    models = Models(SimpleNamespace(ollama_model="old", ai_model_ram_gb=16))
    models.job = {}
    calls = []

    def pull(request):
        calls.append(request.url.path)
        return httpx.Response(200, json={"status": "success"})

    @asynccontextmanager
    async def hold():
        yield

    db = AsyncMock()
    async with httpx.AsyncClient(base_url="http://test", transport=httpx.MockTransport(pull)) as client:
        ollama = SimpleNamespace(
            client=client, installed=AsyncMock(return_value=[]), json=AsyncMock(return_value={"done": True})
        )
        state = SimpleNamespace(
            ollama=ollama, gate=SimpleNamespace(busy=False, hold=hold), db=SimpleNamespace(require=lambda: db)
        )
        await models.provision(state, "new", "download")
        assert models.job["phase"] == "downloaded" and models.active == "old"
        db.execute.assert_not_awaited()
        ollama.json.assert_not_awaited()
        models.job = {}
        await models.provision(state, "new", "activate")
        assert models.job["phase"] == "failed" and models.active == "old"
        ollama.installed.return_value = ["new"]
        models.job = {}
        await models.provision(state, "new", "activate")
        assert models.job["phase"] == "ready" and models.active == "new"
        assert calls == ["/api/pull"]
        db.execute.assert_awaited_once()
