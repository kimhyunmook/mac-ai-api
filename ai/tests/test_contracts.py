import json

import httpx
import pytest

from app.core.config import Settings
from app.datasets.service import prepare
from app.main import create_app
from app.providers.ollama import OllamaInference
from app.repositories.skills import Skills
from app.runtime.agent import AgentRuntime
from app.runtime.schemas import AgentRequest
from app.services.file_requests import read_named
from app.services.workspace import Workspace

KEY = "test-key-" + "x" * 32
TOKEN = "native-token-" + "x" * 32


@pytest.mark.asyncio
async def test_agent_ndjson_activity(tmp_path):
    (tmp_path / "hello.md").write_text("private file contents")
    app = create_app(Settings(ai_api_key=KEY, desktop_workspace_token=TOKEN, ollama_model="local", ai_data_dir=tmp_path))
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"Authorization": "Bearer " + KEY}
        ) as client,
    ):
        app.state.workspace.select(str(tmp_path))
        response = await client.post(
            "/api/agent/chat",
            json={"messages": [{"role": "user", "content": "hello.md 읽어줘"}]},
            headers={"Accept": "application/x-ndjson", "x-desktop-agent-ticket": app.state.workspace.issue()},
        )
        frames = [json.loads(line) for line in response.text.splitlines()]
        events = [frame["activity"] for frame in frames[:-1]]
        assert [e["stage"] for e in events] == ["planning", "plan", "tool", "result"]
        assert events[-1]["path"] == "hello.md"
        assert "private file contents" not in str(events)
        assert frames[-1]["activities"] == [events[1], events[3]]
        assert frames[-1]["done"] and "private file contents" in frames[-1]["message"]["content"]
        assert not app.state.gate.busy


@pytest.mark.asyncio
async def test_agent_activity_before_completion_and_disconnect():
    import asyncio
    from types import SimpleNamespace

    from app.api.agent import activity_stream
    from app.core.security import GenerationGate
    from app.runtime.activity import report

    stopped = asyncio.Event()

    async def run(*args):
        try:
            report("plan", kind="chat", objective="Answer")
            await asyncio.Event().wait()
        finally:
            stopped.set()

    state = SimpleNamespace(gate=GenerationGate(), agent=SimpleNamespace(run=run), models=SimpleNamespace(active="x"))
    stream = activity_stream(state, None, None)
    try:
        frame = await asyncio.wait_for(anext(stream.body_iterator), 1)
        assert json.loads(frame)["activity"]["objective"] == "Answer"
        assert state.gate.busy and not stopped.is_set()
    finally:
        await stream.cleanup()
    assert stopped.is_set() and not state.gate.busy


@pytest.fixture
def workspace(tmp_path):
    w = Workspace(TOKEN)
    w.select(str(tmp_path))
    scope = w.claim(w.issue())
    yield w, scope, tmp_path
    scope.close()
    w.close()


def test_fuzzy_reads_actual_file_and_preserves_crlf(workspace):
    w, s, root = workspace
    (root / "AGENTS.md").write_bytes(b"# Rules\r\nSecond\r\n")
    result = read_named(s, "agent.md", "local")
    assert result["references_read"] == ["AGENTS.md"]
    read = s.execute("read_file", {"path": "AGENTS.md"})
    assert read["content"] == "# Rules\r\nSecond\r\n"
    assert read["start_line"] == 1


def test_mutations_read_proof_conflicts_backups_and_append_idempotency(workspace):
    w, s, root = workspace
    (root / "file.txt").write_text("before\n")
    assert (
        s.execute("append_file", {"path": "file.txt", "content": "after\n", "expected_revision": "fake"})["code"]
        == "READ_REQUIRED"
    )
    before = s.execute("read_file", {"path": "file.txt"})
    args = {"path": "file.txt", "content": "after\n", "expected_revision": before["revision"]}
    result = s.execute("append_file", args)
    assert result["verified"]
    assert s.execute("append_file", args)["verified"]
    assert (root / "file.txt").read_text() == "before\nafter\n"
    assert (root / ".mac-ai-history" / result["backup_id"]).is_file()
    newest = s.execute("read_file", {"path": "file.txt"})
    (root / "file.txt").write_text("external edit")
    assert (
        s.execute("delete_file", {"path": "file.txt", "expected_revision": newest["revision"]})["code"]
        == "REVISION_CONFLICT"
    )


def test_path_boundaries_tickets_and_workspace_changes(workspace, tmp_path):
    w, s, root = workspace
    outside = root.parent / "outside-private.txt"
    outside.write_text("private")
    (root / "escape.txt").symlink_to(outside)
    for path in ("../outside-private.txt", "/etc/passwd", ".env", "escape.txt"):
        assert "error" in s.execute("read_file", {"path": path})
    ticket = w.issue()
    claimed = w.claim(ticket)
    claimed.close()
    with pytest.raises(ValueError):
        w.claim(ticket)
    pending = w.issue()
    w.select(str(root))
    with pytest.raises(ValueError):
        w.claim(pending)
    assert s.execute("list_directory", {"path": ""})["code"] == "WORKSPACE_CHANGED"


def row(i):
    return {"messages": [{"role": "user", "content": f"Question {i}"}, {"role": "assistant", "content": f"Answer {i}"}]}


def test_dataset_validation_splits_privacy_and_leakage():
    a = prepare({"rows": [row(i) for i in range(10)], "seed": 4})
    assert a == prepare({"rows": [row(i) for i in range(10)], "seed": 4})
    assert {k: len(v) for k, v in a.items()} == {"train": 8, "valid": 1, "test": 1}
    with pytest.raises(ValueError, match="leakage"):
        prepare({"splits": {"train": [row(1)], "valid": [row(1)], "test": [row(2)]}})
    bad = row(0)
    bad["messages"][0]["content"] = "api_key=super-secret-value"
    with pytest.raises(ValueError, match="private"):
        prepare({"rows": [bad, row(1), row(2)]})
    with pytest.raises(ValueError, match="Duplicate"):
        prepare({"rows": [row(1)] * 3})


@pytest.mark.asyncio
async def test_http_contracts_auth_streaming_and_errors(tmp_path):
    calls = []
    ndjson = b'{"message":{"content":"hello"},"done":false}\n{"done":true}\n'

    class Stream(httpx.AsyncByteStream):
        def __init__(self, raw):
            self.raw = raw

        async def __aiter__(self):
            yield self.raw

    def upstream(request):
        calls.append(request)
        if request.url.path == "/api/version":
            return httpx.Response(200, json={"version": "test"})
        if request.url.path == "/api/chat":
            return httpx.Response(200, stream=Stream(ndjson), headers={"content-type": "application/x-ndjson"})
        if request.url.path == "/v1/chat/completions":
            return httpx.Response(
                200,
                stream=Stream(b'data: {"test":true}\n\ndata: [DONE]\n\n'),
                headers={"content-type": "text/event-stream"},
            )
        return httpx.Response(422, stream=Stream(b'{"error":"upstream validation"}'))

    app = create_app(
        Settings(ai_api_key=KEY, ollama_model="local", ai_data_dir=tmp_path), httpx.MockTransport(upstream)
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        assert (await client.get("/health")).status_code == 200
        assert (await client.get("/ready")).status_code == 401
        client.headers["Authorization"] = "Bearer " + KEY
        assert (await client.get("/ready")).json()["backend"] == "python"
        assert (await client.get("/v1/models")).json()["data"][0]["id"] == "local"
        assert (await client.post("/api/chat", json={"model": "other"})).status_code == 404
        assert (await client.post("/api/chat", content="{")).status_code == 400
        assert (await client.post("/api/chat", content=" " * 1048577)).status_code == 413
        assert (
            await client.post("/api/chat", json={"model": "local"}, headers={"Origin": "https://bad.example"})
        ).status_code == 403
        response = await client.post("/api/chat", json={"model": "local", "stream": True, "messages": []})
        assert response.content == ndjson
        assert not app.state.gate.busy
        response = await client.post("/v1/chat/completions", json={"model": "local", "stream": True})
        assert response.text.endswith("data: [DONE]\n\n")
        assert (await client.post("/v1/responses", json={"model": "local", "store": True})).status_code == 400
        assert (await client.post("/v1/messages", json={"model": "local"})).status_code == 400
        assert (
            await client.post("/v1/messages", json={"model": "local"}, headers={"anthropic-version": "2023-06-01"})
        ).status_code == 422
        assert all("authorization" not in request.headers for request in calls)
        lease = app.state.gate.acquire()
        assert (await client.post("/api/chat", json={"model": "local"})).status_code == 429
        lease.release()
        lease.release()
        support = (await client.get("/api/training/capabilities")).json()
        assert not support["enabled"]
        assert any("opt-in" in reason for reason in support["reasons"])


@pytest.mark.asyncio
async def test_native_permissions_and_explicit_agent_read(tmp_path):
    (tmp_path / "AGENTS.md").write_text("# Guidelines")
    app = create_app(
        Settings(ai_api_key=KEY, desktop_workspace_token=TOKEN, ollama_model="local", ai_data_dir=tmp_path)
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"Authorization": "Bearer " + KEY}
        ) as client,
    ):
        assert (await client.post("/api/local/workspace", json={"path": str(tmp_path)})).status_code == 403
        native = {"x-desktop-workspace-token": TOKEN}
        before_selection = {"messages": [{"role": "user", "content": "agent.md 읽어봐"}], "workspace": {"dir": None}}
        browser = await client.post("/api/agent/chat", json=before_selection)
        assert "workspace_permission" not in browser.json()
        ticket = (await client.post("/api/local/ticket", headers=native)).json()["ticket"]
        blocked = await client.post(
            "/api/agent/chat", json=before_selection, headers={"x-desktop-agent-ticket": ticket}
        )
        assert blocked.json()["workspace_permission"] == "select_folder"
        assert blocked.json()["tool_events"] == []
        assert (
            await client.post("/api/local/workspace", json={"path": str(tmp_path)}, headers=native)
        ).status_code == 200
        ticket = (await client.post("/api/local/ticket", headers=native)).json()["ticket"]
        body = {
            "messages": [{"role": "user", "content": "agent.md 읽어봐"}],
            "model": "local",
            "workspace": {"dir": str(tmp_path)},
        }
        response = await client.post("/api/agent/chat", json=body, headers={"x-desktop-agent-ticket": ticket})
        assert response.status_code == 200, response.text
        assert response.json()["references_read"] == ["AGENTS.md"]
        assert "workspace_permission" not in response.json()
        assert (
            await client.post("/api/agent/chat", json=body, headers={"x-desktop-agent-ticket": ticket})
        ).status_code == 403
        response = await client.post(
            "/api/local/files", json={"action": "attach_file", "arguments": {"path": "AGENTS.md"}}, headers=native
        )
        assert response.json()["content"] == "# Guidelines"


@pytest.mark.asyncio
async def test_autonomous_search_recovers_premature_question_and_validates_evidence(tmp_path):
    (tmp_path / "chat.tsx").write_text('export const Composer = () => <input placeholder="Message" />;')
    workspace = Workspace(TOKEN)
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())

    class Provider:
        step = 0

        async def supports_tools(self, model):
            return True

        async def json(self, path, body):
            if "format" in body:
                return {
                    "message": {"content": json.dumps({"kind": "find_files", "objective": "입력창 관련 구현 탐색"})}
                }
            self.step += 1
            if self.step == 1:
                return {"message": {"role": "assistant", "content": "폴더를 지정해 주세요."}}
            if self.step == 2:
                calls = [("finish_exploration", {"outcome": "found", "files": ["fake.tsx"], "answer": "허위 파일"})]
            elif self.step == 3:
                calls = [("search_files", {"query": "input", "mode": "content"})]
            elif self.step == 4:
                calls = [("read_file", {"path": "chat.tsx"})]
            else:
                calls = [
                    (
                        "finish_exploration",
                        {
                            "outcome": "found",
                            "files": ["chat.tsx"],
                            "answer": "입력창은 chat.tsx의 Composer에 있습니다.",
                        },
                    )
                ]
            return {
                "message": {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [{"function": {"name": name, "arguments": args}} for name, args in calls],
                }
            }

    provider = Provider()
    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(provider), Skills(None))
    try:
        result = await runtime.run(
            AgentRequest(messages=[{"role": "user", "content": "여기서 input 창 관련된 파일 찾아봐"}]), "local", scope
        )
        assert result["discovery"]["status"] == "completed"
        assert result["references_read"] == ["chat.tsx"]
        assert provider.step == 5
        assert any(e["result"].get("code") == "EVIDENCE_REQUIRED" for e in result["tool_events"])
        assert result["execution"]["status"] == "no_change"
    finally:
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_upstream_timeout_releases_gate(tmp_path):
    async def upstream(request):
        raise httpx.ReadTimeout("test timeout")

    app = create_app(
        Settings(ai_api_key=KEY, ollama_model="local", ai_data_dir=tmp_path), httpx.MockTransport(upstream)
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test", headers={"Authorization": "Bearer " + KEY}
        ) as client,
    ):
        assert (await client.get("/ready")).status_code == 503
        response = await client.post("/api/chat", json={"model": "local"})
        assert response.status_code == 504
        assert not app.state.gate.busy


def test_move_delete_restore_and_gitignore(workspace):
    w, s, root = workspace
    (root / "original.txt").write_text("original")
    (root / ".gitignore").write_text("ignored/\n")
    (root / "ignored").mkdir()
    (root / "ignored/private.txt").write_text("secret")
    assert not s.execute("search_files", {"query": "secret", "mode": "content"})["matches"]
    rev = s.execute("read_file", {"path": "original.txt"})["revision"]
    moved = s.execute("move_file", {"path": "original.txt", "destination": "moved.txt", "expected_revision": rev})
    assert moved["verified"]
    rev = s.execute("read_file", {"path": "moved.txt"})["revision"]
    deleted = s.execute("delete_file", {"path": "moved.txt", "expected_revision": rev})
    assert deleted["verified"]
    restored = s.execute("restore_file", {"change_id": deleted["backup_id"], "expected_current_revision": ""})
    assert restored["verified"]
    assert (root / "moved.txt").read_text() == "original"


@pytest.mark.asyncio
async def test_stream_disconnect_before_first_frame_always_releases_slot():
    from app.api.compat import OwnedStream
    from app.core.security import GenerationGate

    gate = GenerationGate()
    lease = gate.acquire()
    closed = []

    async def chunks():
        yield b"frame"

    async def cleanup():
        closed.append(True)
        lease.release()

    async def receive():
        return {"type": "http.disconnect"}

    async def send(message):
        raise OSError("client disconnected before first frame")

    from starlette.requests import ClientDisconnect

    response = OwnedStream(chunks(), cleanup=cleanup)
    with pytest.raises(ClientDisconnect):
        await response({"type": "http", "asgi": {"spec_version": "2.4"}}, receive, send)
    assert closed and not gate.busy


@pytest.mark.asyncio
async def test_context_keeps_visible_failed_reply_only_in_recent_history():
    from types import SimpleNamespace

    from app.core.security import GenerationGate
    from app.services.context import compose

    class Provider:
        async def complete(self, model, messages, **kwargs):
            assert json.loads(messages[-1]["content"])["recent_user_messages"] == []
            return {"content": '{"action":"keep","summary":null}'}

    state = SimpleNamespace(settings=Settings(ai_api_key=KEY), gate=GenerationGate(), inference=Provider())
    prompt = {"role": "user", "content": "문서 읽어 줘"}
    reply = {"role": "assistant", "content": "파일을 찾지 못했습니다."}
    session = {
        "dir": None, "context_summary": None, "session_memory_summary": None, "summary_through_turn_id": None,
        "turns": [
            {"id": "1", "status": "failed", "messages": [prompt, reply]},
            {"id": "2", "status": "failed", "messages": [prompt]},
            {"id": "3", "status": "cancelled", "messages": [prompt, reply]},
            {"id": "4", "status": "pending", "messages": [prompt]},
        ],
    }
    result = await compose(state, session, "왜 실패했어?", None, "local")
    assert result["messages"] == [prompt, {"role": "assistant", "content": "[이전 작업 미완료] 파일을 찾지 못했습니다."}]
    assert reply["content"] == "파일을 찾지 못했습니다."
    assert result["summary"] is None


@pytest.mark.asyncio
async def test_context_recent_eight_turns_and_persisted_summary():
    from types import SimpleNamespace

    from app.core.security import GenerationGate
    from app.services.context import compose

    recorded = []

    class Pool:
        async def execute(self, *args):
            recorded.append(args)
            return "UPDATE 1"

    pool = Pool()

    class Provider:
        async def json(self, path, body):
            if body.get("format"):
                return {"message": {"content": '{"action":"keep","summary":null}'}}
            transcript = json.loads(body["messages"][1]["content"])["older_messages"]
            assert len(transcript) == 4
            assert transcript[0]["content"] == "user 1"
            return {"message": {"content": "첫 두 턴의 사실 요약"}}

    state = SimpleNamespace(
        settings=Settings(ai_api_key=KEY),
        gate=GenerationGate(),
        inference=OllamaInference(Provider()),
        db=SimpleNamespace(require=lambda: pool),
    )
    session = {
        "id": "1",
        "dir": None,
        "context_summary": None,
        "session_memory_summary": "Use metric units for measurements.",
        "session_memory_version": 1,
        "summary_through_turn_id": None,
        "turns": [
            {
                "id": str(i),
                "status": "completed",
                "messages": [
                    {"role": "user", "content": f"user {i}"},
                    {"role": "assistant", "content": f"assistant {i}"},
                ],
            }
            for i in range(1, 11)
        ],
    }
    result = await compose(state, session, "next", None, "local")
    assert len(result["messages"]) == 16
    assert result["messages"][0]["content"] == "user 3"
    assert result["messages"][-1]["content"] == "assistant 10"
    assert result["summary"] == "첫 두 턴의 사실 요약"
    assert recorded[0][3] == 2
    assert result["sessionMemory"] == session["session_memory_summary"]
    assert not result["memoryUpdated"]
    assert len(recorded) == 1
    assert not state.gate.busy


@pytest.mark.asyncio
async def test_tree_listing_continues_after_model_passes_a_file_as_directory(tmp_path):
    (tmp_path / "AGENT.md").write_text("# Guidelines")
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "guide.md").write_text("# Guide")
    workspace = Workspace(TOKEN)
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())

    class Provider:
        requests = 0

        async def supports_tools(self, model):
            return True

        async def json(self, path, body):
            if "format" in body:
                return {"message": {"content": json.dumps({"kind": "list_files", "objective": "폴더 트리"})}}
            self.requests += 1
            if self.requests <= 2:
                name, arguments = "list_directory", {"path": "AGENT.md"}
            elif self.requests == 3:
                name, arguments = "list_directory", {"path": "docs"}
            else:
                name, arguments = (
                    "finish_exploration",
                    {"outcome": "found", "files": ["AGENT.md", "docs/guide.md"], "answer": "폴더 트리"},
                )
            return {
                "message": {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [{"function": {"name": name, "arguments": arguments}}],
                }
            }

    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(Provider()), Skills(None))
    try:
        body = AgentRequest(messages=[{"role": "user", "content": "폴더 구조 트리로 만들어봐"}])
        result = await runtime.run(body, "local", scope)
        assert result["discovery"]["status"] == "completed"
        assert [e["result"]["code"] for e in result["tool_events"] if "error" in e["result"]] == [
            "NOT_A_DIRECTORY",
            "REPEATED_FAILURE",
        ]
        assert "workspace_permission" not in result
    finally:
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_edit_completion_review_recovers_an_omitted_second_file(tmp_path):
    workspace = Workspace(TOKEN)
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())

    class Provider:
        edits = 0

        async def supports_tools(self, model):
            return True

        async def json(self, path, payload):
            schema = payload.get("format", {})
            if schema.get("title") == "Task":
                return {"message": {"content": json.dumps({"kind": "modify_files", "objective": "Create a and b"})}}
            if schema.get("title") == "ChangeReview":
                changes = json.loads(payload["messages"][-1]["content"])["changes"]
                paths = {change["path"] for change in changes if change["verified"]}
                return {
                    "message": {
                        "content": json.dumps(
                            {
                                "complete": paths == {"a.txt", "b.txt"},
                                "feedback": "Both verified" if "b.txt" in paths else "b.txt is missing",
                            }
                        )
                    }
                }
            if self.edits == 0 or (self.edits == 1 and "failed review" in payload["messages"][-1]["content"]):
                target = ("a.txt", "b.txt")[self.edits]
                self.edits += 1
                return {
                    "message": {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "function": {
                                    "name": "create_file",
                                    "arguments": {"path": target, "content": "verified"},
                                },
                            }
                        ],
                    }
                }
            return {"message": {"role": "assistant", "content": "Both files are finished."}}

    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(Provider()), Skills(None))
    try:
        result = await runtime.run(
            AgentRequest(messages=[{"role": "user", "content": "Create a.txt and b.txt"}]), "local", scope
        )
        assert result["execution"]["status"] == "completed"
        assert [e["result"]["complete"] for e in result["tool_events"] if e["name"] == "review_completion"] == [
            False,
            True,
        ]
        assert (tmp_path / "a.txt").read_text() == (tmp_path / "b.txt").read_text() == "verified"
    finally:
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_literal_file_writes_use_verified_tools_and_respect_workspace(tmp_path):
    workspace = Workspace(TOKEN)
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())
    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(None), Skills(None))
    readme = tmp_path / "readme.md"
    readme.write_bytes(b"# Project\r\n")
    append = AgentRequest(messages=[{"role": "user", "content": "이 프로젝트 readme.md 에 hi 라고 적어봐"}])
    create = AgentRequest(messages=[{"role": "user", "content": 'notes.txt 파일을 "hello world" 내용으로 만들어줘'}])
    try:
        denied = await runtime.run(append, "local", None)
        assert denied["execution"]["status"] == "failed"
        assert readme.read_bytes() == b"# Project\r\n"
        result = await runtime.run(append, "local", scope)
        assert [event["name"] for event in result["tool_events"]] == ["read_file", "append_file"]
        assert result["execution"]["status"] == "completed"
        assert readme.read_bytes() == b"# Project\r\nhi\r\n"

        result = await runtime.run(create, "local", scope)
        assert [event["name"] for event in result["tool_events"]] == ["create_file"]
        assert result["execution"]["status"] == "completed"
        assert (tmp_path / "notes.txt").read_text() == "hello world"
        repeated = await runtime.run(create, "local", scope)
        assert repeated["execution"]["status"] == "failed"
        assert (tmp_path / "notes.txt").read_text() == "hello world"
    finally:
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_follow_up_appends_to_resolved_file_from_previous_turn(tmp_path):
    workspace = Workspace(TOKEN)
    workspace.select(str(tmp_path))
    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(None), Skills(None))
    readme = tmp_path / "README.md"
    original = b"# Project\r\n" + b"Body\r\n" * 130
    readme.write_bytes(original)
    messages = [{"role": "user", "content": "redme.md 읽어봐"}]

    async def turn():
        scope = workspace.claim(workspace.issue())
        try:
            return await runtime.run(AgentRequest(messages=messages), "local", scope)
        finally:
            scope.close()

    try:
        read = await turn()
        assert read["references_read"] == ["README.md"]
        readme.write_bytes(original + b"Updated after first turn\r\n")
        messages.extend([read["message"], {"role": "user", "content": "그러고 마지막에 ai 가 수정함 문서에 작성화"}])

        result = await turn()
        assert [event["name"] for event in result["tool_events"]] == ["read_file", "read_file", "append_file"]
        assert result["execution"]["status"] == "completed"
        assert result["execution"]["actions"][0]["path"] == "README.md"
        assert readme.read_bytes() == original + "Updated after first turn\r\nai 가 수정함\r\n".encode()

        messages.extend([result["message"], {"role": "user", "content": '그 문서 끝에 "확인 완료"라고 추가해 줘'}])
        result = await turn()
        assert result["execution"]["status"] == "completed"
        assert readme.read_bytes().endswith("ai 가 수정함\r\n확인 완료\r\n".encode())

        (tmp_path / "notes.txt").write_text("Notes\n")
        messages.extend([result["message"], {"role": "user", "content": 'notes.txt 끝에 "별도 메모"를 추가해 줘'}])
        result = await turn()
        assert result["execution"]["actions"][0]["path"] == "notes.txt"
        assert (tmp_path / "notes.txt").read_text() == "Notes\n별도 메모\n"
        assert readme.read_bytes().endswith("ai 가 수정함\r\n확인 완료\r\n".encode())
    finally:
        workspace.close()


def test_readme_name_never_routes_document_edits_to_read_shortcut():
    from app.services.file_requests import explicit_read, literal_write

    assert explicit_read("README.md 파일 읽어봐")
    assert explicit_read("read README.md")
    assert explicit_read("read `README.md`")
    assert literal_write("README.md에 hi라고 적어봐") == ("append_file", "README.md", "hi")
    assert explicit_read("다시 읽어봐")
    for prompt in (
        "README.md에 문서 작성하는 방법을 알려줘",
        "README.md 읽고 실행 방법을 보강해줘",
        "README.md에 hi라고 적어봐도 돼?",
    ):
        assert not explicit_read(prompt)
        assert literal_write(prompt) is None


@pytest.mark.asyncio
async def test_session_memory_replaces_retains_and_clears_without_advancing_history():
    from types import SimpleNamespace

    from fastapi import HTTPException

    from app.core.security import GenerationGate
    from app.services.context import compose

    initial = {
        "id": "1",
        "dir": None,
        "context_summary": "Archived conversation",
        "summary_through_turn_id": 7,
        "session_memory_summary": None,
        "session_memory_version": 0,
        "turns": [
            {
                "id": "8",
                "status": "completed",
                "messages": [
                    {"role": "user", "content": "Previous context"},
                    {"role": "assistant", "content": "Previous response"},
                ],
            }
        ],
    }

    class Pool:
        row = initial.copy()
        writes = 0

        async def execute(self, sql, session_id, memory, version):
            assert sql == "services.context.compose.chat_sessions2"
            assert "summary_through_turn_id" not in sql
            assert session_id == 1
            if self.row["session_memory_version"] != version:
                return "UPDATE 0"
            self.writes += 1
            self.row.update(session_memory_summary=memory, session_memory_version=version + 1)
            return "UPDATE 1"

    pool = Pool()

    class Provider:
        def __init__(self):
            self.decision = {"action": "replace", "summary": "Use concise headings."}
            self.observed = None

        async def json(self, path, body):
            assert path == "/api/chat"
            assert body["format"]["title"] == "SessionMemoryDecision"
            assert body["options"]["temperature"] == 0
            self.observed = json.loads(body["messages"][1]["content"])
            return {"message": {"content": json.dumps(self.decision)}}

    provider = Provider()
    state = SimpleNamespace(
        settings=Settings(ai_api_key=KEY),
        gate=GenerationGate(),
        inference=OllamaInference(provider),
        db=SimpleNamespace(require=lambda: pool),
    )

    first = await compose(
        state,
        pool.row.copy(),
        "Use concise headings in this conversation.",
        None,
        "local",
    )
    assert first["sessionMemory"] == "Use concise headings."
    assert first["summary"] == "Archived conversation"
    assert len(first["messages"]) == 2
    assert first["memoryUpdated"]
    assert provider.observed["recent_user_messages"] == ["Previous context"]

    stale = pool.row.copy()
    provider.decision = {"action": "replace", "summary": "Use descriptive headings."}
    replacement = await compose(state, pool.row.copy(), "Switch to descriptive headings.", None, "local")
    assert provider.observed["current_summary"] == first["sessionMemory"]
    assert replacement["sessionMemory"] == "Use descriptive headings."

    with pytest.raises(HTTPException) as conflict:
        await compose(state, stale, "Conflicting update", None, "local")
    assert conflict.value.status_code == 409

    provider.decision = {"action": "keep", "summary": ""}
    ordinary = await compose(state, pool.row.copy(), "What is the current time?", None, "local")
    assert ordinary["sessionMemory"] == replacement["sessionMemory"]
    assert not ordinary["memoryUpdated"]
    assert pool.writes == 2

    provider.decision = {"action": "replace", "summary": "가" * 1000}
    with pytest.raises(HTTPException) as invalid:
        await compose(state, pool.row.copy(), "Invalid decision", None, "local")
    assert invalid.value.status_code == 502
    assert pool.writes == 2

    provider.decision = {"action": "clear", "summary": None}
    cleared = await compose(
        state,
        pool.row.copy(),
        "Remove my standing formatting preference.",
        None,
        "local",
    )
    assert cleared["sessionMemory"] is None
    assert cleared["memoryUpdated"]
    assert pool.writes == 3
    assert pool.row["summary_through_turn_id"] == 7


async def test_plain_chat_uses_inference_provider_without_offering_tools():
    class ChatProvider:
        async def supports_tools(self, model):
            pytest.fail("Plain chat should not check tool calling capabilities")

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            assert model == "local"
            assert tools is None and schema is None
            assert messages[-1] == {"role": "user", "content": "안녕하세요"}
            return {"role": "assistant", "content": "안녕하세요!"}

    runtime = AgentRuntime(Settings(ai_api_key=KEY), ChatProvider(), Skills(None))
    body = AgentRequest(auto_skill=True, messages=[{"role": "user", "content": "안녕하세요"}])

    response = await runtime.run(body, "local", None)

    assert response["message"]["content"] == "안녕하세요!"
    assert response["tool_events"] == []
    assert response["execution"]["status"] == "no_change"


@pytest.mark.parametrize("proposed, expected", [("rust-code-review", "rust-code-review"), ("unknown", None)])
async def test_auto_skill_uses_one_bounded_plan_and_counts_both_calls(proposed, expected):
    from app.repositories.skills import Skill

    class Registry:
        async def listing(self):
            return {
                "skills": [
                    {"name": "rust-code-review", "description": "Review Rust code."},
                    {"name": "web-design", "description": "Review web layouts."},
                ]
            }

        async def resolve(self, name):
            assert name == expected
            return Skill(name, "Selected skill instructions", None)

    class Backend:
        calls = 0

        async def json(self, path, body):
            assert path == "/api/chat"
            self.calls += 1
            if self.calls == 1:
                data = json.loads(body["messages"][-1]["content"])
                assert [s["name"] for s in data["skills"]] == ["rust-code-review", "web-design"]
                assert "Selected skill instructions" not in json.dumps(body)
                assert "tools" not in body and body["options"]["num_predict"] == 160
                content = json.dumps({"kind": "chat", "objective": "Review sample", "skill": proposed})
            else:
                assert ("Selected skill instructions" in body["messages"][0]["content"]) is bool(expected)
                assert "tools" not in body
                content = "리뷰 결과"
            return {"message": {"content": content}, "prompt_eval_count": 100, "eval_count": 20}

    backend = Backend()
    runtime = AgentRuntime(Settings(ai_api_key=KEY), OllamaInference(backend), Registry())
    body = AgentRequest(auto_skill=True, messages=[{"role": "user", "content": "Review this Rust example"}])
    response = await runtime.run(body, "local", None)

    assert backend.calls == 2
    assert response["skill"] == expected
    assert response["usage"] == {
        "input_tokens": 200,
        "output_tokens": 40,
        "total_tokens": 240,
        "measured_calls": 2,
        "unmeasured_calls": 0,
    }
