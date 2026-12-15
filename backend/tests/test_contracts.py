import json

import httpx
import pytest

from app.core.config import Settings
from app.datasets.service import prepare
from app.main import create_app
from app.services.file_requests import read_named
from app.services.workspace import Workspace

KEY = "test-key-" + "x" * 32
TOKEN = "native-token-" + "x" * 32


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
        assert (
            await client.post("/api/agent/chat", json=body, headers={"x-desktop-agent-ticket": ticket})
        ).status_code == 403
        response = await client.post(
            "/api/local/files", json={"action": "attach_file", "arguments": {"path": "AGENTS.md"}}, headers=native
        )
        assert response.json()["content"] == "# Guidelines"


@pytest.mark.asyncio
async def test_autonomous_search_recovers_premature_question_and_validates_evidence(tmp_path):
    from types import SimpleNamespace

    from app.api.agent import AgentRequest, run_agent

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
    state = SimpleNamespace(
        models=SimpleNamespace(active="local"), workspace=workspace, settings=Settings(ai_api_key=KEY), ollama=provider
    )
    try:
        result = await run_agent(
            AgentRequest(messages=[{"role": "user", "content": "여기서 input 창 관련된 파일 찾아봐"}]), state, scope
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
            transcript = json.loads(body["messages"][1]["content"])["older_messages"]
            assert len(transcript) == 4
            assert transcript[0]["content"] == "user 1"
            return {"message": {"content": "첫 두 턴의 사실 요약"}}

    state = SimpleNamespace(
        settings=Settings(ai_api_key=KEY),
        gate=GenerationGate(),
        ollama=Provider(),
        db=SimpleNamespace(require=lambda: pool),
    )
    session = {
        "id": "1",
        "dir": None,
        "context_summary": None,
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
    assert not state.gate.busy
