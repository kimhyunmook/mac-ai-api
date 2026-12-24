import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from app.api.progress import progress_stream
from app.core.config import Settings
from app.core.security import GenerationGate
from app.providers.ollama import Ollama, OllamaInference
from app.repositories.skills import Skills
from app.runtime.agent import AgentRuntime
from app.runtime.schemas import AgentRequest
from app.services.context import compose
from app.services.workspace import Workspace


class Frames(httpx.AsyncByteStream):
    def __init__(self, messages, pause=None, done=True):
        self.messages = messages
        self.pause = pause
        self.done = done

    async def __aiter__(self):
        for message in self.messages:
            data = (json.dumps({"message": message}, ensure_ascii=False) + "\n").encode()
            yield data[:2]
            yield data[2:]
        if self.pause:
            await self.pause.wait()
        if self.done:
            yield b'{"message":{},"done":true,"eval_count":5,"prompt_eval_count":9}\n'


@pytest.mark.asyncio
async def test_public_delta_before_done_and_no_thinking():
    pause = asyncio.Event()

    def upstream(request):
        assert json.loads(request.content)["stream"] is True
        return httpx.Response(200, stream=Frames([{"thinking": "private"}, {"content": "안녕"}], pause))

    settings = Settings(ai_api_key="t" * 40)
    client = Ollama(settings, httpx.MockTransport(upstream))
    agent = AgentRuntime(settings, OllamaInference(client), Skills(None))
    body = AgentRequest(messages=[{"role": "user", "content": "안녕"}])
    stream = progress_stream(lambda: agent.run(body, "local", None))
    try:
        async with asyncio.timeout(2):
            async for line in stream.body_iterator:
                assert "private" not in line
                frame = json.loads(line)
                if frame.get("activity", {}).get("stage") == "delta":
                    assert frame["activity"]["text"] == "안녕"
                    pause.set()
        assert pause.is_set()
        assert frame["message"]["content"] == "안녕"
        assert frame["usage"]["output_tokens"] == 5
        assert frame["activities"] == []
    finally:
        await stream.cleanup()
        await client.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("complete", [False, True])
async def test_tools_wait_for_complete_model_round(tmp_path, complete):
    def upstream(request):
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"capabilities": ["tools"]})
        body = json.loads(request.content)
        assert body["stream"]
        if "format" in body:
            plan = json.dumps({"kind": "inspect_files", "objective": "문서를 확인하겠습니다."})
            return httpx.Response(200, stream=Frames([{"content": plan[:8]}, {"content": plan[8:]}]))
        if body["messages"][-1].get("tool_name") == "read_file":
            name, args = "finish_exploration", {"outcome": "found", "files": ["doc.md"], "answer": "확인했습니다."}
        else:
            name, args = "read_file", {"path": "doc.md"}
        call = {"function": {"name": name, "arguments": args}}
        return httpx.Response(200, stream=Frames([{"content": "draft"}, {"tool_calls": [call]}], done=complete))

    (tmp_path / "doc.md").write_text("data")
    workspace = Workspace("w" * 40)
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())
    settings = Settings(ai_api_key="t" * 40)
    client = Ollama(settings, httpx.MockTransport(upstream))
    agent = AgentRuntime(settings, OllamaInference(client), Skills(None))
    body = AgentRequest(messages=[{"role": "user", "content": "프로젝트 문서 확인해줘"}])
    stream = progress_stream(lambda: agent.run(body, "local", scope))
    try:
        frames = [json.loads(line) async for line in stream.body_iterator]
        events = [frame["activity"] for frame in frames[:-1]]
        assert "draft" not in str(events) and "delta" not in str(events)
        plan = next(i for i, event in enumerate(events) if event["stage"] == "plan")
        assert plan < next(i for i, event in enumerate(events) if event["stage"] == "tool")
        tools = [event["name"] for event in events if event["stage"] == "result"]
        if complete:
            assert tools == ["list_directory", "read_file", "finish_exploration"]
            assert [e["round"] for e in events if e["stage"] == "model"] == [1, 2]
            assert frames[-1]["message"]["content"] == "확인했습니다."
        else:
            assert tools == ["list_directory"]
            assert frames[-1]["stop_reason"] == "model_error"
    finally:
        await stream.cleanup()
        await client.close()
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_context_reports_memory_and_preserves_preferences_on_literal_read():
    class Provider:
        async def complete(self, *args, **kwargs):
            return {"content": '{"action":"keep","summary":null}'}

    state = SimpleNamespace(settings=Settings(ai_api_key="t" * 40), inference=Provider(), gate=GenerationGate())
    session = dict(dir=None, turns=[], context_summary=None, summary_through_turn_id=None, session_memory_summary="한국어")
    for prompt, expected in [("doc.md 읽어줘", []), ("프로젝트 구조를 설명해 줘", ["memory"])]:
        stream = progress_stream(lambda prompt=prompt: compose(state, session, prompt, None, "local"), context=True)
        try:
            frames = [json.loads(line) async for line in stream.body_iterator]
            assert [f["activity"]["stage"] for f in frames[:-1]] == expected
            assert frames[-1]["context"]["sessionMemory"] == "한국어"
        finally:
            await stream.cleanup()
