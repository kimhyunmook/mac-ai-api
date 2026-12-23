import asyncio
import json
import logging
from time import monotonic
from uuid import uuid4

from pydantic import ValidationError

from app.providers.mcp import McpError
from app.runtime.activity import tool_activity
from app.services.blocking import run_blocking
from app.services.tools import MUTATIONS, READ_ONLY, WORKSPACE_TOOLS, ReferenceArgs
from app.services.workspace import relative


def offered_tools(task, skill):
    tools = []
    if task and task.kind != "chat":
        allowed = READ_ONLY - {"get_system_info"} if task.explores else READ_ONLY | MUTATIONS
        tools = [tool.schema(name) for name, tool in WORKSPACE_TOOLS.items() if name in allowed]
        if task.explores:
            tools.append(task.finish_tool())
    if skill and skill.reference_tool:
        definition = dict(skill.reference_tool["function"], parameters=ReferenceArgs.model_json_schema())
        tools.append({"type": "function", "function": definition})
    return tools


class ToolExecutor:
    def __init__(self, run, scope, skills):
        self.run = run
        self.scope = scope
        self.skills = skills
        self.read_pages = {}
        self.mutations = {}
        self.iteration = 0
        self.mcp_rows = {}
        self.mcp_tools = None

    def record(self, name, args, value, source=None, *, started=None):
        event = {
            "operation_id": str(uuid4()),
            "name": name,
            "arguments": args,
            "result": value,
            "iteration": self.iteration,
        }
        if started is not None:
            event["latency_ms"] = round((monotonic() - started) * 1000, 2)
        if source:
            event["source"] = source
        self.run.events.append(event)
        tool_activity(name, args, value)
        return event["operation_id"]

    async def workspace_call(self, name, args, source=None):
        started = monotonic()
        if source:
            tool_activity(name, args)
        key = None
        previous = None
        if name == "read_file" and source is None:
            try:
                key = (relative(args["path"]), args["start_line"], args["max_lines"])
                previous = self.read_pages.get(key)
            except ValueError:
                pass  # Scope supplies the existing path denial and error contract.
        work = asyncio.create_task(run_blocking(self.scope.execute, name, args, previous[0] if previous else None))
        try:
            value = await asyncio.shield(work)
        except asyncio.CancelledError:
            # The descriptor must remain alive and any completed write must still appear in evidence.
            while not work.done():
                try:
                    await asyncio.shield(work)
                except asyncio.CancelledError:
                    continue
            self.record(name, args, work.result(), source, started=started)
            raise
        if previous and value is previous[0]:
            value = {k: v for k, v in value.items() if k != "content"}
            value.update(
                reused=True,
                cached_operation_id=previous[1],
                note="Use the matching page already in this conversation or request next_start_line.",
            )
        operation = self.record(name, args, value, source, started=started)
        if self.mcp_tools and name in MUTATIONS and value.get("verified"):
            self.mcp_tools.clear()
        if name == "read_file" and "error" not in value:
            self.run.references.append(value["path"])
            if key and not value.get("reused"):
                self.read_pages[key] = (value, operation)
        return value

    async def dispatch(self, name, args, offered_names, repeated):
        started = monotonic()
        tool_activity(name, args)
        tool = WORKSPACE_TOOLS.get(name)
        if name not in offered_names:
            code = "ACCESS_DENIED" if tool or name == "read_skill_reference" else "TOOL_NOT_FOUND"
            value = {"error": "Tool unavailable for this task", "code": code}
        elif repeated:
            value = {"error": "Repeated identical failed call blocked", "code": "REPEATED_FAILURE"}
        else:
            try:
                if name in self.mcp_rows and self.mcp_tools:
                    return await self.mcp_call(name, args, started)
                if tool:
                    args = tool.arguments.model_validate(args).model_dump()
                    if self.scope is not None:
                        if name not in MUTATIONS:
                            return await self.workspace_call(name, args)
                        key = name, json.dumps(args, sort_keys=True)
                        if key not in self.mutations:
                            value = await self.workspace_call(name, args)
                            if value.get("verified") is True:
                                self.mutations[key] = value
                            return value
                        value = {
                            "reused": True,
                            "path": self.mutations[key]["path"],
                            "note": "This exact mutation already completed.",
                        }
                    else:
                        value = {"error": "Workspace authorization required", "code": "ACCESS_DENIED"}
                else:
                    args = ReferenceArgs.model_validate(args).model_dump()
                    content = await self.skills.reference(self.run.skill, args["path"])
                    value = {"error": "Unknown reference path", "code": "PATH_NOT_FOUND"}
                    if content is not None:
                        self.run.references.append(args["path"])
                        value = {"content": content}
            except ValidationError:
                value = {"error": "Invalid tool arguments", "code": "INVALID_ARGUMENT"}
        logged_args = args if isinstance(args, dict) else {}
        if "error" in value and "path" not in value:
            value["path"] = logged_args.get("path") if isinstance(logged_args.get("path"), str) else None
        self.record(name, logged_args, value, started=started)
        return value

    async def mcp_call(self, name, args, started):
        row = self.mcp_rows[name]
        receipt = None
        if row["mcp_server_id"] == "filesystem" and row["policy"] == "read":
            receipt = (name, json.dumps(args, sort_keys=True))
            if receipt in self.mcp_tools.receipts:
                value = {
                    "reused": True,
                    "cached_operation_id": self.mcp_tools.receipts[receipt],
                    "note": "Use the existing result or request a different range.",
                }
                self.record(name, {}, value, "mcp", started=started)
                return value
        pool = self.mcp_tools.manager.db.pool
        audit = None
        try:
            audit = await pool.fetchval(
                """INSERT INTO mac_ai.mcp_tool_events(task_id,tool_name,status,latency_ms)
                VALUES($1,$2,'running',0) RETURNING id""",
                self.run.id,
                name,
            )
        except Exception:
            logging.getLogger(__name__).warning("MCP audit write failed for task %s", self.run.id)
        status = "cancelled"
        try:
            try:
                value = await self.mcp_tools.call(self, row, args)
            except (McpError, OSError, ValueError, TypeError, KeyError) as error:
                code = str(error) if isinstance(error, McpError) else "ACCESS_DENIED"
                hint = "Use the tool input schema and a project-relative path; use '.' for the root."
                value = {"error": "MCP tool could not complete the authorized operation", "code": code, "hint": hint}
            safe_args = {
                field: val for field, val in args.items() if field in {"path", "paths", "source", "destination"}
            }
            operation = self.record(name, safe_args, value, "mcp", started=started)
            if receipt is not None and "error" not in value:
                self.mcp_tools.receipts[receipt] = operation
            status = str(value.get("code", "ok"))
            return value
        finally:
            if audit is not None:
                try:
                    await pool.execute(
                        "UPDATE mac_ai.mcp_tool_events SET status=$2,latency_ms=$3 WHERE id=$1",
                        audit,
                        status,
                        (monotonic() - started) * 1000,
                    )
                except Exception:
                    logging.getLogger(__name__).warning("MCP audit update failed for task %s", self.run.id)
