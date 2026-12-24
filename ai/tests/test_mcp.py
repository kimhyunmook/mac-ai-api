from types import SimpleNamespace

import pytest

from app.core.config import Settings
from app.providers.mcp import Mcp, McpError
from app.repositories.skills import Skills
from app.runtime.mcp_tools import McpTools, safe_snapshot
from app.runtime.run_state import RunState
from app.runtime.tools import ToolExecutor
from app.services.agent_task import Task, evidence
from app.services.workspace import Workspace

KEY = "test-api-key-" + "x" * 32


def test_snapshot_excludes_nonregular_hidden_ignored_and_credentials(tmp_path):
    project = tmp_path / "project"
    project.mkdir()
    (project / "public.txt").write_text("ordinary data")
    (project / ".gitignore").write_text("ignored.txt\n")
    (project / "ignored.txt").write_text("ignored data")
    (project / ".env").write_text("private")
    (project / "credentials.json").write_text("{}")
    (project / "secret.txt").write_text("password=abcdefghi")
    (tmp_path / "outside.txt").write_text("outside")
    (project / "linked.txt").symlink_to(tmp_path / "outside.txt")
    target = tmp_path / "snapshot"
    target.mkdir()
    workspace = Workspace()
    workspace.select(str(project))
    scope = workspace.claim(workspace.issue())
    try:
        assert safe_snapshot(scope, target) is False
        assert [entry.name for entry in target.iterdir()] == ["public.txt"]
    finally:
        scope.close()
        workspace.close()


@pytest.mark.asyncio
async def test_real_filesystem_mcp_reads_creates_edits_and_moves_with_native_evidence(tmp_path):
    class Pool:
        async def fetchval(self, query, *args):
            return 1

        async def execute(self, *args):
            pass

    manager = Mcp(Settings(ai_api_key=KEY), SimpleNamespace(pool=Pool()))
    if not manager.node or not manager.official.is_file():
        pytest.skip("Install the locked GUI dependencies to test the official MCP server")
    workspace = Workspace()
    project = tmp_path / "workspace"
    project.mkdir()
    (project / "guide.txt").write_text("old line\n")
    workspace.select(str(project))
    scope = workspace.claim(workspace.issue())
    run = RunState("local", workspace.status(), None, task=Task(kind="modify_files", objective="Edit a guide"))
    executor = ToolExecutor(run, scope, Skills(None))
    extension = McpTools(manager, scope, run, False)
    executor.mcp_tools = extension
    try:
        connection = manager.connection({"id": "filesystem", "transport": "stdio"})
        catalog = await connection.request("list")
        manager.catalog["filesystem"] = {entry["name"]: entry for entry in catalog}

        def tool(name, policy="read"):
            return {
                "name": "mcp_filesystem_" + name,
                "mcp_server_id": "filesystem",
                "mcp_name": name,
                "policy": policy,
                "input_schema": manager.catalog["filesystem"][name]["inputSchema"],
            }

        assert (
            "guide.txt"
            in (await extension.call(executor, tool("search_files"), {"path": ".", "pattern": "*.txt"}))["content"]
        )
        assert "guide.txt" in (await extension.call(executor, tool("directory_tree"), {"path": "."}))["content"]
        assert (await extension.call(executor, tool("list_allowed_directories"), {}))["directories"] == ["."]
        read = await extension.call(executor, tool("read_multiple_files"), {"paths": ["guide.txt"]})
        assert "old line" in read["content"] and evidence(run.events)["files_read"][0]["revision"]
        revision = read["files"][0]["revision"]
        with pytest.raises(ValueError):
            await extension.call(executor, tool("read_text_file"), {"path": "../outside.txt"})
        args = {"path": "another.txt", "content": "new file\n"}
        with pytest.raises(McpError, match="MCP_APPROVAL_REQUIRED"):
            await extension.call(executor, tool("write_file", "approved_write"), args)
        extension.approved = True
        result = await extension.call(executor, tool("write_file", "approved_write"), args)
        assert result["verified"] and "new file" in result["diff"]
        edit_args = {
            "path": "guide.txt",
            "expected_revision": revision,
            "edits": [{"oldText": "old line", "newText": "new line"}],
        }
        assert (await extension.call(executor, tool("edit_file", "approved_write"), edit_args | {"dryRun": True}))[
            "preview"
        ]
        assert (project / "guide.txt").read_text() == "old line\n"
        result = await extension.call(executor, tool("edit_file", "approved_write"), edit_args)
        assert result["verified"] and "-old line" in result["diff"]
        await extension.call(executor, tool("read_text_file"), {"path": "guide.txt"})
        moved = await extension.call(
            executor,
            tool("move_file", "approved_write"),
            {"source": "guide.txt", "destination": "renamed.txt", "expected_revision": result["revision"]},
        )
        assert moved["verified"] and not (project / "guide.txt").exists()
        assert (project / "renamed.txt").read_text() == "new line\n"
        assert (await extension.call(executor, tool("create_directory", "approved_write"), {"path": "docs"}))[
            "verified"
        ]
        assert await manager.connection({"id": "filesystem", "transport": "stdio"}).request("list")
        assert manager.connections["filesystem"].process.pid == connection.process.pid
    finally:
        extension.clear()
        scope.close()
        workspace.close()
        await manager.close()
