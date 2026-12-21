import asyncio
import contextlib
import json
import logging
import os
import re
import shutil
import signal
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from app.core.config import resources

READ = {
    "read_text_file",
    "read_multiple_files",
    "list_directory",
    "directory_tree",
    "search_files",
    "get_file_info",
    "list_allowed_directories",
}
WRITE = {"write_file", "edit_file", "move_file", "create_directory"}
TOOL_NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
SERVER_ID = re.compile(r"^[a-z][a-z0-9_]{0,23}$")
ENDPOINT = re.compile(r"^http://127\.0\.0\.1:([1-9][0-9]{0,4})/[a-zA-Z0-9/_-]*$")


class McpError(ValueError):
    pass


class Connection:
    def __init__(self, node, bridge, kind, target):
        self.argv = (str(node), str(bridge), kind, str(target))
        self.process = None
        self.reader = None
        self.ready = None
        self.pending = {}
        self.serial = 0
        self.dirty = True
        self.lock = asyncio.Lock()

    async def _listen(self, process):
        try:
            while line := await process.stdout.readline():
                frame = json.loads(line)
                if frame.get("ready") and not self.ready.done():
                    self.ready.set_result(True)
                elif frame.get("changed"):
                    self.dirty = True
                elif pending := self.pending.get(frame.get("id")):
                    if not pending.done():
                        if "error" in frame:
                            pending.set_exception(McpError(frame["error"]))
                        else:
                            pending.set_result(frame.get("result"))
        except (ValueError, OSError, AttributeError, TypeError):
            pass
        finally:
            self.dirty = True
            for item in [self.ready, *self.pending.values()]:
                if item is not None and not item.done():
                    item.set_exception(McpError("MCP_DISCONNECTED"))

    async def _close(self):
        process, self.process = self.process, None
        if process:
            # A process group owns the SDK bridge and stdio filesystem child.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(process.wait(), 1)
            except TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                await process.wait()
        if self.reader:
            self.reader.cancel()
            await asyncio.gather(self.reader, return_exceptions=True)
            self.reader = None
        self.dirty = True

    async def close(self):
        async with self.lock:
            await self._close()

    async def request(self, op, **args):
        async with self.lock:
            try:
                async with asyncio.timeout(7):
                    if self.process is None or self.process.returncode is not None or self.reader.done():
                        await self._close()
                        self.ready = asyncio.get_running_loop().create_future()
                        self.process = await asyncio.create_subprocess_exec(
                            *self.argv,
                            stdin=asyncio.subprocess.PIPE,
                            stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.DEVNULL,
                            start_new_session=True,
                            limit=600 * 1024,
                            env={"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"},
                        )
                        self.reader = asyncio.create_task(self._listen(self.process))
                        await self.ready
                    self.serial += 1
                    identifier = self.serial
                    pending = asyncio.get_running_loop().create_future()
                    self.pending[identifier] = pending
                    if op == "list":
                        self.dirty = False
                    try:
                        self.process.stdin.write(json.dumps(dict(id=identifier, op=op, **args)).encode() + b"\n")
                        await self.process.stdin.drain()
                        return await pending
                    finally:
                        self.pending.pop(identifier, None)
            except (TimeoutError, OSError) as error:
                await self._close()
                raise McpError("MCP_UNAVAILABLE") from error
            except asyncio.CancelledError:
                await self._close()
                raise
            except McpError:
                if op == "list":
                    self.dirty = True
                raise


class Mcp:
    def __init__(self, settings, db):
        self.settings = settings
        self.db = db
        self.connections = {}
        self.catalog = {}
        self.sync_lock = asyncio.Lock()
        self.sandbox = None
        self.monitor = None
        if getattr(sys, "frozen", False):
            runtime = Path(sys.executable).resolve().parents[1]
            self.node = runtime / "node"
            self.bridge = runtime / "mcp/scripts/mcp-bridge.mjs"
        else:
            self.node = shutil.which("node")
            self.bridge = resources() / "gui/scripts/mcp-bridge.mjs"
        self.official = self.bridge.parent.parent / "node_modules/@modelcontextprotocol/server-filesystem/dist/index.js"

    async def configure(self):
        if not self.db.pool:
            return
        configured = []
        for name, entry in self.settings.mcp_external_servers.items():
            match = ENDPOINT.fullmatch(entry.url)
            if name == "filesystem" or not SERVER_ID.fullmatch(name) or not match or int(match[1]) > 65535:
                continue
            configured.append(name)
            await self.db.pool.execute(
                """INSERT INTO mac_ai.mcp_servers(id,transport,endpoint) VALUES($1,'http',$2)
                ON CONFLICT(id) DO UPDATE SET endpoint=excluded.endpoint,
                enabled=CASE WHEN mac_ai.mcp_servers.endpoint=excluded.endpoint THEN mac_ai.mcp_servers.enabled ELSE false END""",
                name,
                entry.url,
            )
        await self.db.pool.execute(
            """UPDATE mac_ai.mcp_servers SET enabled=false,status='disconnected'
            WHERE transport='http' AND NOT id=ANY($1::text[]) AND enabled""",
            configured,
        )

    def start_monitor(self):
        if self.db.pool and self.monitor is None:
            self.monitor = asyncio.create_task(self._monitor())

    async def _monitor(self):
        while True:
            try:
                for server in await self.db.pool.fetch("SELECT * FROM mac_ai.mcp_servers WHERE enabled ORDER BY id"):
                    with contextlib.suppress(McpError):
                        await self.sync(server)
            except Exception:
                logging.getLogger(__name__).warning("MCP registry monitoring failed")
            await asyncio.sleep(5)

    def connection(self, server):
        name = server["id"]
        if not self.node or not self.bridge.is_file():
            raise McpError("MCP_RUNTIME_MISSING")
        if name not in self.connections:
            if server["transport"] == "stdio":
                if name != "filesystem" or not self.official.is_file():
                    raise McpError("MCP_RUNTIME_MISSING")
                if self.sandbox is None:
                    self.sandbox = TemporaryDirectory(prefix="mac-ai-mcp-")
                kind, target = "filesystem", Path(self.sandbox.name).resolve()
            else:
                configured = self.settings.mcp_external_servers.get(name)
                if not configured or configured.url != server["endpoint"] or not ENDPOINT.fullmatch(configured.url):
                    raise McpError("MCP_ENDPOINT_NOT_CONFIGURED")
                kind, target = "http", configured.url
            self.connections[name] = Connection(self.node, self.bridge, kind, target)
        return self.connections[name]

    async def sync(self, server, *, force=False):
        name = server["id"]
        async with self.sync_lock:
            if not await self.db.pool.fetchval("SELECT enabled FROM mac_ai.mcp_servers WHERE id=$1", name):
                return
            try:
                connection = self.connection(server)
                if not force and not connection.dirty and name in self.catalog:
                    return
                tools = await connection.request("list")
                if not isinstance(tools, list):
                    raise McpError("MCP_INVALID_CATALOG")
                await self.save_catalog(name, tools)
                self.catalog[name] = {tool["name"]: tool for tool in tools}
            except McpError as error:
                self.catalog.pop(name, None)
                await self.db.pool.execute("UPDATE mac_ai.mcp_servers SET status=$2 WHERE id=$1", name, str(error))
                raise

    async def save_catalog(self, name, tools):
        seen = []
        async with self.db.pool.acquire() as db, db.transaction():
            for tool in tools:
                remote = tool.get("name", "")
                schema = tool.get("inputSchema")
                if not TOOL_NAME.fullmatch(remote) or not isinstance(schema, dict) or schema.get("type") != "object":
                    continue
                alias = f"mcp_{name}_{remote}"
                if len(alias) > 64:
                    continue
                policy = "catalog"
                if name == "filesystem":
                    policy = "read" if remote in READ else "approved_write" if remote in WRITE else "catalog"
                elif (
                    remote in self.settings.mcp_external_servers[name].read_tools
                    and tool.get("annotations", {}).get("readOnlyHint") is True
                    and tool.get("annotations", {}).get("destructiveHint") is not True
                ):
                    policy = "read"
                await db.execute(
                    """INSERT INTO mac_ai.tools(name,description,input_schema,output_schema,enabled,mcp_server_id,
                    mcp_name,policy,available,last_synced_at) VALUES($1,$2,$3,$4,false,$5,$6,$7,true,now())
                    ON CONFLICT(mcp_server_id,mcp_name) DO UPDATE SET description=excluded.description,
                    input_schema=excluded.input_schema,output_schema=excluded.output_schema,policy=excluded.policy,
                    available=true,last_synced_at=now()""",
                    alias,
                    (tool.get("description") or remote)[:4096],
                    schema,
                    tool.get("outputSchema"),
                    name,
                    remote,
                    policy,
                )
                seen.append(remote)
            await db.execute(
                "UPDATE mac_ai.tools SET available=false WHERE mcp_server_id=$1 AND NOT mcp_name=ANY($2::text[])",
                name,
                seen,
            )
            await db.execute("UPDATE mac_ai.mcp_servers SET status='connected',last_synced_at=now() WHERE id=$1", name)

    async def eligible(self, task, scope, selected_skill, approval):
        pool = self.db.pool
        if pool is None:
            return []
        workspace = scope is not None and scope.fd is not None and task and task.kind != "chat"
        if not workspace and not selected_skill:
            return []
        for server in await pool.fetch("SELECT * FROM mac_ai.mcp_servers WHERE enabled ORDER BY id"):
            if (server["id"] == "filesystem" and not workspace) or (
                server["id"] != "filesystem" and not selected_skill
            ):
                continue
            with contextlib.suppress(McpError):
                await self.sync(server)
        records = await pool.fetch(
            """SELECT t.* FROM mac_ai.tools t JOIN mac_ai.mcp_servers s ON s.id=t.mcp_server_id
            WHERE t.available AND t.enabled AND s.enabled AND s.status='connected' AND t.policy<>'catalog'
            AND ((s.id='filesystem' AND $1::boolean) OR (s.id<>'filesystem' AND EXISTS (
                SELECT 1 FROM mac_ai.skill_tools st WHERE st.tool_name=t.name AND st.skill_name=$2)))
            ORDER BY (t.policy='approved_write' AND $3::boolean) DESC,(s.id='filesystem') DESC,t.name""",
            bool(workspace),
            selected_skill,
            approval,
        )
        relevant = {
            "list_files": {"list_directory", "directory_tree", "get_file_info", "list_allowed_directories"},
            "find_files": {"search_files", "read_text_file", "read_multiple_files", "directory_tree"},
            "inspect_files": {"read_text_file", "read_multiple_files", "get_file_info"},
            "modify_files": READ | WRITE,
        }
        return [
            row
            for row in records
            if (row["policy"] != "approved_write" or (approval and task and task.kind == "modify_files"))
            and (
                row["mcp_server_id"] != "filesystem"
                or row["mcp_name"] in relevant.get(task.kind if task else "", set())
            )
            and row["mcp_server_id"] in self.catalog
        ][:6]

    async def authorize(self, row):
        server = row["mcp_server_id"]
        enabled = await self.db.pool.fetchval(
            """SELECT t.enabled AND t.available AND s.enabled AND t.policy=$2 FROM mac_ai.tools t
            JOIN mac_ai.mcp_servers s ON s.id=t.mcp_server_id WHERE t.name=$1""",
            row["name"],
            row["policy"],
        )
        if not enabled or server not in self.catalog:
            raise McpError("ACCESS_DENIED")

    async def call(self, row, arguments):
        server = row["mcp_server_id"]
        await self.authorize(row)
        connection = self.connections[server]
        if connection.dirty:
            status = await self.db.pool.fetchrow("SELECT * FROM mac_ai.mcp_servers WHERE id=$1", server)
            await self.sync(status)
            if self.catalog.get(server, {}).get(row["mcp_name"], {}).get("inputSchema") != row["input_schema"]:
                raise McpError("MCP_SCHEMA_CHANGED")
            enabled = await self.db.pool.fetchval(
                "SELECT available AND enabled AND policy=$2 FROM mac_ai.tools WHERE name=$1", row["name"], row["policy"]
            )
            if not enabled:
                raise McpError("ACCESS_DENIED")
        value = await connection.request("call", name=row["mcp_name"], args=arguments)
        if not isinstance(value, dict) or value.get("isError"):
            raise McpError("MCP_TOOL_FAILED")
        return value

    async def close(self):
        if self.monitor:
            self.monitor.cancel()
            await asyncio.gather(self.monitor, return_exceptions=True)
        await asyncio.gather(*(connection.close() for connection in self.connections.values()))
        if self.sandbox:
            self.sandbox.cleanup()
