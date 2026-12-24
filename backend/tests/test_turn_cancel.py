import asyncio
import json

import httpx
import pytest

from app.core.config import Settings
from app.main import create_app

KEY = "t" * 48
STOP = "/internal/cancel/7/42"


class Turns:
    def __init__(self):
        self.rows = {(7, 42): "pending", (7, 41): "completed", (8, 43): "pending"}

    async def fetchval(self, sql, session, turn, *args):
        status = self.rows.get((session, turn))
        return status == "pending"


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/chat", "/api/agent/chat"])
async def test_stop_running_response_releases_slot_and_does_not_cancel_other_turns(tmp_path, path):
    started = asyncio.Event()
    stopped = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'{"message":{"content":"test"},"done":false}\n'
            started.set()
            await asyncio.Event().wait()

        async def aclose(self):
            stopped.set()

    app = create_app(
        Settings(ai_api_key=KEY, ollama_model="local", ai_data_dir=tmp_path),
        httpx.MockTransport(lambda _: httpx.Response(200, stream=Slow())),
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"Authorization": "Bearer " + KEY}
        ) as client,
        asyncio.timeout(5),
    ):
        pool = Turns()
        app.state.db.require = lambda: pool
        headers = {"Accept": "application/x-ndjson", "x-studio-turn": "7:42"}
        payload = {"model": "local", "messages": [{"role": "user", "content": "안녕"}], "stream": True}
        generation = asyncio.create_task(client.post(path, json=payload, headers=headers))
        try:
            await started.wait()
            assert app.state.gate.busy
            assert (await client.post(STOP, headers={"Authorization": ""})).status_code == 401
            assert (await client.post("/internal/cancel/8/43")).status_code == 200
            assert not stopped.is_set()
            pool.rows[7, 42] = "cancelled"  # committed by Nest before dispatch
            assert (await client.post(STOP)).status_code == 200
            assert not app.state.gate.busy and stopped.is_set()
            response = await generation
            assert json.loads(response.text.splitlines()[-1])["cancelled"]
            assert not app.state.active_turns
            assert pool.rows == {(7, 42): "cancelled", (7, 41): "completed", (8, 43): "pending"}
            assert (await client.post(STOP)).status_code == 200
            assert (await client.post(path, json=payload, headers=headers)).status_code == 409
        finally:
            generation.cancel()
            await asyncio.gather(generation, return_exceptions=True)
