import asyncio
import threading

import pytest

from app.core.config import Settings
from app.repositories.skills import Skills
from app.runtime.agent import AgentRuntime
from app.runtime.run_state import RunState
from app.runtime.schemas import AgentRequest
from app.runtime.tools import ToolExecutor
from app.services.agent_task import Task
from app.services.file_requests import literal_directory
from app.services.workspace import Workspace

KEY = "test-key-" + "x" * 32


@pytest.fixture
def project(tmp_path):
    workspace = Workspace()
    workspace.select(str(tmp_path))
    scope = workspace.claim(workspace.issue())
    try:
        yield tmp_path, scope
    finally:
        scope.close()
        workspace.close()


@pytest.mark.parametrize(
    "prompt, path",
    [
        ("test 폴더 생성", "test"),
        ("test 폴더를 생성해 주세요.", "test"),
        ("`새 폴더` 만들어 줘", None),
        ("'새 작업' 디렉터리 만들어줘", "새 작업"),
        ("create a directory named Test", "Test"),
        ("test 폴더 생성 방법 알려줘", None),
        ("test 폴더 생성하지 마", None),
        ("test 폴더 생성?", None),
        ("test 폴더 목록 보여줘", None),
        ("test 폴더 생성 후 파일 작성", None),
        ("새 폴더 생성", None),
    ],
)
def test_literal_directory(prompt, path):
    assert literal_directory(prompt) == path


async def test_folder_creation_without_model_routing(project):
    root, scope = project
    runtime = AgentRuntime(Settings(ai_api_key=KEY), None, Skills(None))

    async def request(prompt, selected=scope):
        body = AgentRequest(messages=[{"role": "user", "content": prompt}], auto_skill=True, num_ctx=65536)
        return await runtime.run(body, "gemma4:e4b", selected)

    denied = await request("test 폴더 생성", None)
    assert denied["execution"]["attempted"] == 0 and not (root / "test").exists()
    result = await request("test 폴더 생성")
    assert result["task"]["kind"] == "modify_files"
    assert [e["name"] for e in result["tool_events"]] == ["create_directory"]
    assert result["execution"]["completed"] == 1 and (root / "test").is_dir()
    assert result["execution"]["actions"][0]["verified"]
    nested = await request("test/하위 폴더 만들어줘")
    assert nested["execution"]["completed"] == 1 and (root / "test/하위").is_dir()
    for path, code in [
        ("test", "ALREADY_EXISTS"),
        ("missing/test", "PATH_NOT_FOUND"),
        ("../escape", "ACCESS_DENIED"),
        ("/test", "ACCESS_DENIED"),
        (".git/test", "ACCESS_DENIED"),
    ]:
        result = await request(f"{path} 폴더 생성")
        assert result["execution"]["status"] == "failed"
        assert result["execution"]["actions"][0]["code"] == code
    assert (root / "test/하위").is_dir()


def test_directory_search_and_read_pagination(project):
    root, scope = project
    for name in ("a.txt", "b.txt", "c.txt"):
        (root / name).write_text("match\nmatch\n")
    (root / ".env").write_text("SECRET")
    (root / "link.txt").symlink_to(root / "a.txt")
    page = scope.execute("list_directory", {"path": "", "limit": 2})
    assert [entry["path"] for entry in page["entries"]] == ["a.txt", "b.txt"]
    second = scope.execute("list_directory", {"path": "", "limit": 2, "offset": page["next_offset"]})
    assert [entry["path"] for entry in second["entries"]] == ["c.txt"]
    assert second["next_offset"] is None

    query = {"query": "match", "mode": "content", "limit": 2}
    first = scope.execute("search_files", query)
    second = scope.execute("search_files", query | {"offset": first["next_offset"]})
    assert [entry["path"] for entry in first["matches"]] == ["a.txt", "a.txt"]
    assert [entry["path"] for entry in second["matches"]] == ["b.txt", "b.txt"]
    first_read = scope.execute("read_file", {"path": "a.txt", "max_lines": 1})
    second_read = scope.execute("read_file", {"path": "a.txt", "start_line": first_read["next_start_line"]})
    assert second_read["revision"] == first_read["revision"]
    assert second_read["start_line"] == 2
    for path in (".env", "link.txt", "../a.txt"):
        assert scope.execute("read_file", {"path": path})["code"] == "ACCESS_DENIED"


async def test_tools_validate_cache_by_revision_and_deduplicate_writes(project):
    root, scope = project
    file = root / "guide.txt"
    file.write_text("original")
    state = RunState("local", {}, None)
    executor = ToolExecutor(state, scope, Skills(None))
    offered = {"read_file", "append_file"}
    assert (await executor.dispatch("missing", {}, offered, False))["code"] == "TOOL_NOT_FOUND"
    invalid = {"path": file.name, "start_line": "1"}
    assert (await executor.dispatch("read_file", invalid, offered, False))["code"] == "INVALID_ARGUMENT"
    assert (await executor.dispatch("delete_file", {}, offered, False))["code"] == "ACCESS_DENIED"
    args = {"path": file.name}
    read = await executor.dispatch("read_file", args, offered, False)
    repeat = await executor.dispatch("read_file", args | {"start_line": 1, "max_lines": 80}, offered, False)
    assert repeat["reused"] and "content" not in repeat
    file.write_text("updated")
    new = await executor.dispatch("read_file", args, offered, False)
    assert new["content"] == "updated" and new["revision"] != read["revision"]
    append = args | {"content": " once", "expected_revision": new["revision"]}
    assert (await executor.dispatch("append_file", append, offered, False))["verified"]
    assert (await executor.dispatch("append_file", append, offered, False))["reused"]
    assert file.read_text() == "updated once"
    assert state.result("done")["execution"]["completed"] == 1


async def test_batch_results_keep_order_and_evidence_when_output_is_truncated(project):
    root, scope = project
    (root / "guide.txt").write_text("read me")

    class Provider:
        calls = 0

        async def supports_tools(self, model):
            return True

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            if schema:
                return {"content": '{"kind":"inspect_files","objective":"Inspect guide"}'}
            self.calls += 1
            if self.calls == 1:
                return {
                    "role": "assistant",
                    "thinking": "model private reasoning",
                    "tool_calls": [
                        {"function": {"name": "missing", "arguments": {}}},
                        {"function": {"name": "read_file", "arguments": {"path": "guide.txt"}}},
                    ],
                }
            assert [message["tool_name"] for message in messages[-2:]] == ["missing", "read_file"]
            assert "thinking" not in messages[-3]
            return {"content": "Unfinished", "_done_reason": "length"}

    body = AgentRequest(messages=[{"role": "user", "content": "Explain how the documentation works"}])
    runtime = AgentRuntime(Settings(ai_api_key=KEY), Provider(), Skills(None))
    result = await runtime.run(body, "local", scope)
    assert result["stop_reason"] == "output_limit"
    assert result["discovery"]["files"] == ["guide.txt"]
    assert len(result["discovery"]["evidence"]["files_read"][0]["revision"]) == 64


async def test_total_tool_budget_rejects_batch_before_executing(project):
    _, scope = project

    class Provider:
        async def supports_tools(self, model):
            return True

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            if schema:
                return {"content": '{"kind":"modify_files","objective":"Prepare two notes"}'}
            return {
                "tool_calls": [
                    {"function": {"name": "create_file", "arguments": {"path": name, "content": "note"}}}
                    for name in ("a.txt", "b.txt")
                ]
            }

    runtime = AgentRuntime(Settings(ai_api_key=KEY, ai_tool_calls=2), Provider(), Skills(None))
    result = await runtime.run(
        AgentRequest(messages=[{"role": "user", "content": "Prepare notes for the project in two different files"}]),
        "local",
        scope,
    )
    assert result["stop_reason"] == "tool_limit"
    assert [event["name"] for event in result["tool_events"]] == ["list_directory"]


async def test_cancelled_file_call_records_completed_write(project, monkeypatch):
    root, scope = project
    entered, release = threading.Event(), threading.Event()
    execute = scope.execute

    def delayed(*args):
        entered.set()
        assert release.wait(2)
        return execute(*args)

    monkeypatch.setattr(scope, "execute", delayed)
    state = RunState("local", {}, None)
    executor = ToolExecutor(state, scope, Skills(None))
    work = asyncio.create_task(
        executor.dispatch("create_file", {"path": "a.txt", "content": "content"}, {"create_file"}, False)
    )
    try:
        assert await asyncio.to_thread(entered.wait, 2)
        work.cancel()
    finally:
        release.set()
    with pytest.raises(asyncio.CancelledError):
        await work
    assert (root / "a.txt").read_text() == "content"
    assert state.events[0]["result"]["verified"] is True


def test_truncated_search_cannot_prove_absence():
    task = Task(kind="find_files", objective="Locate the feature")
    events = [
        {"name": "search_files", "arguments": {"query": query}, "result": {"scan_truncated": True, "matches": []}}
        for query in ("feature", "implementation")
    ]
    with pytest.raises(ValueError, match="Broaden search"):
        task.finish({"files": [], "answer": "Nothing found", "outcome": "not_found"}, events)


async def test_agent_timeout_keeps_evidence(project):
    root, scope = project
    (root / "guide.txt").write_text("read me")

    class Provider:
        calls = 0

        async def supports_tools(self, model):
            return True

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            if schema:
                return {"content": '{"kind":"inspect_files","objective":"Inspect guide"}'}
            self.calls += 1
            if self.calls == 1:
                return {"tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "guide.txt"}}}]}
            await asyncio.Future()

    runtime = AgentRuntime(Settings(ai_api_key=KEY, ai_agent_timeout_seconds=1), Provider(), Skills(None))
    result = await runtime.run(
        AgentRequest(messages=[{"role": "user", "content": "Explain how the documentation works"}]), "local", scope
    )
    assert result["stop_reason"] == "agent_timeout"
    assert result["discovery"]["files"] == ["guide.txt"]


async def test_tool_incompatible_model_cannot_execute_project_plan(project):
    from fastapi import HTTPException

    _, scope = project

    class Provider:
        async def supports_tools(self, model):
            return False

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            assert schema
            return {"content": '{"kind":"inspect_files","objective":"Inspect guide"}'}

    runtime = AgentRuntime(Settings(ai_api_key=KEY), Provider(), Skills(None))
    with pytest.raises(HTTPException) as error:
        await runtime.run(
            AgentRequest(messages=[{"role": "user", "content": "Explain how the documentation works"}]), "local", scope
        )
    assert error.value.status_code == 400


@pytest.mark.parametrize("budget", [4, 6])
async def test_collect_all_pages_before_replanning(project, budget):
    import json

    from app.runtime import activity

    root, scope = project
    (root / "notes").mkdir()
    (root / "notes/a.md").write_text("first\n" * 120 + "last")
    (root / "notes/b.md").write_text("second")
    frames = []

    class Provider:
        async def supports_tools(self, model):
            return True

        async def complete(self, model, messages, *, context, output_tokens, tools=None, schema=None):
            title = schema["title"]
            paths = ["notes/a.md", "notes/b.md"]
            if title == "Task":
                data = dict(kind="inspect_files", objective="Review notes")
            elif title == "CollectionStep":
                choices = schema["properties"]["paths"]["items"]["enum"]
                data = dict(objective="Collect notes", action="read", paths=choices + choices, query="")
            elif title == "NextAction":
                evidence = json.loads(messages[-1]["content"])["evidence"]
                assert [e["result"]["content"] for e in evidence[2:]] == ["first\n" * 120, "last", "second"]
                data = dict(objective="Compare both notes")
            else:
                assert title == "FinishArgs"
                assert json.loads(messages[-1]["content"])["plan"] == "Compare both notes"
                data = dict(outcome="found", files=paths, answer="Both notes inspected")
            return {"content": json.dumps(data)}

    token = activity.sink.set(frames.append)
    try:
        runtime = AgentRuntime(Settings(ai_api_key=KEY, ai_tool_calls=budget), Provider(), Skills(None))
        result = await runtime.run(AgentRequest(messages=[{"role": "user", "content": "Review notes"}]), "local", scope)
    finally:
        activity.sink.reset(token)
    plans = [e for e in frames if e["stage"] == "plan"]
    assert plans[2]["paths"] == ["notes/a.md", "notes/b.md"]
    assert frames.index(plans[2]) < next(i for i, e in enumerate(frames) if e.get("name") == "read_file")
    if budget == 4:
        assert result["stop_reason"] == "tool_limit"
        assert all(e["kind"] != "replan" for e in plans)
    else:
        assert plans[-1]["kind"] == "replan"
        assert result["discovery"]["status"] == "completed"
        assert result["references_read"] == plans[2]["paths"]
