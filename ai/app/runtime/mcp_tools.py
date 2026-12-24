import difflib
import json
import os
import time
from pathlib import Path
from tempfile import TemporaryDirectory

from pathspec import GitIgnoreSpec

from app.datasets.service import SECRET
from app.providers.mcp import WRITE, McpError
from app.services.blocking import run_blocking
from app.services.workspace import directory_fd, read_raw, relative, revision

MAX_ENTRIES = 1500
MAX_BYTES = 4 * 1024 * 1024
SENSITIVE_NAMES = {"credentials.json", "secrets.json", "id_rsa", "id_ed25519", "id_ecdsa", "kubeconfig"}
KEYS = {"path", "paths", "source", "destination"}
FILESYSTEM_DESCRIPTIONS = {
    "search_files": 'Find filenames with a glob. Use {"path":".","pattern":"**/*.tsx"} for TypeScript JSX files. Use native search_files for content.',
    "read_text_file": "Read a project-relative UTF-8 path. Read a candidate as soon as a search or listing identifies it. Optional head or tail.",
    "read_multiple_files": "Read up to three project-relative text paths from the current workspace.",
    "list_directory": 'List one project-relative directory. Use {"path":"."} for the workspace root.',
    "directory_tree": 'Inspect the directory tree for a project-relative path, with "." as root.',
}


def private_path(path):
    path = relative(path)
    if any(
        p.casefold() in SENSITIVE_NAMES or p.casefold().endswith((".key", ".pem", ".p12", ".pfx"))
        for p in path.split("/")
    ):
        raise McpError("ACCESS_DENIED")
    return path


def clip(value, limit=6000):
    return value.encode()[:limit].decode(errors="ignore")


def schema(row):
    parameters = dict(row["input_schema"])
    if row["mcp_server_id"] == "filesystem" and row["mcp_name"] in {"edit_file", "move_file"}:
        parameters["properties"] = {
            **parameters.get("properties", {}),
            "expected_revision": {"type": "string", "description": "Revision from this turn's read_file or MCP read."},
        }
        parameters["required"] = list(parameters.get("required", [])) + ["expected_revision"]
    description = clip(row["description"], 500)
    if row["mcp_server_id"] == "filesystem":
        description = FILESYSTEM_DESCRIPTIONS.get(row["mcp_name"], description)
    return {
        "type": "function",
        "function": {
            "name": row["name"],
            "description": description,
            "parameters": parameters,
        },
    }


def safe_snapshot(scope, target):
    """Materialize only bounded UTF-8 regular files approved by the native scope."""
    entries, size = 0, 0
    truncated = False
    deadline = time.monotonic() + 2

    def visit(path, inherited):
        nonlocal entries, size, truncated
        with directory_fd(scope.fd, path) as fd:
            rules = inherited
            try:
                rules = [*rules, (path, GitIgnoreSpec.from_lines(read_raw(fd, ".gitignore", 65536).splitlines()))]
            except (OSError, ValueError):
                pass
            with os.scandir(fd) as iterator:
                for item in iterator:
                    entries += 1
                    if entries > MAX_ENTRIES or time.monotonic() > deadline:
                        truncated = True
                        return
                    try:
                        child = private_path(f"{path}/{item.name}".lstrip("/"))
                        if item.is_symlink():
                            continue
                        folder = item.is_dir(follow_symlinks=False)
                        ignored = False
                        for base, ruleset in rules:
                            local = child[len(base) + 1 :] if base else child
                            match = ruleset.check_file(local + ("/" if folder else ""))
                            if match.include is not None:
                                ignored = match.include
                        if ignored:
                            continue
                        if folder:
                            if child.count("/") >= 16:
                                truncated = True
                                continue
                            (target / child).mkdir()
                            visit(child, rules)
                        elif item.is_file(follow_symlinks=False):
                            text = read_raw(scope.fd, child, 65536)
                            if SECRET.search(text):
                                continue
                            data = text.encode()
                            if size + len(data) > MAX_BYTES:
                                truncated = True
                                continue
                            (target / child).write_bytes(data)
                            size += len(data)
                    except (OSError, ValueError):
                        continue

    with scope.workspace.lock:
        if scope.fd is None or scope.epoch != scope.workspace.epoch:
            raise McpError("WORKSPACE_CHANGED")
        visit("", [])
    return truncated


class McpTools:
    def __init__(self, manager, scope, run, approved):
        self.manager = manager
        self.scope = scope
        self.run = run
        self.approved = approved
        self.temp = None
        self.truncated = False
        self.receipts = {}

    def clear(self):
        self.receipts.clear()
        if self.temp:
            self.temp.cleanup()
            self.temp = None

    async def mirror(self):
        if not self.temp:
            self.temp = TemporaryDirectory(prefix="workspace-", dir=self.manager.sandbox.name)
            try:
                self.truncated = await run_blocking(safe_snapshot, self.scope, Path(self.temp.name))
            except BaseException:
                self.clear()
                raise
        return Path(self.temp.name).resolve()

    async def apply(self, executor, name, args):
        value = await executor.workspace_call(name, args, "mcp_commit")
        if value.get("verified") is True:
            value["provider"] = "mcp_filesystem"
            self.clear()
        return value

    async def call(self, executor, row, arguments):
        if row["mcp_server_id"] != "filesystem":
            result = await self.manager.call(row, arguments)
            text = "\n".join(block["text"] for block in result.get("content", []) if block.get("type") == "text")
            return {"content": clip(text)}
        if self.scope is None or self.scope.fd is None or self.scope.workspace.epoch != self.scope.epoch:
            raise McpError("WORKSPACE_CHANGED")
        remote = row["mcp_name"]
        allowed = set(row["input_schema"].get("properties", {}))
        if remote in {"edit_file", "move_file"}:
            allowed.add("expected_revision")
        if set(arguments) - allowed:
            raise McpError("INVALID_ARGUMENT")
        for field in ("pattern", "excludePatterns"):
            if field in arguments:
                patterns = arguments[field] if field == "excludePatterns" else [arguments[field]]
                if (
                    not isinstance(patterns, list)
                    or len(patterns) > 12
                    or any(
                        not isinstance(pattern, str)
                        or len(pattern) > 256
                        or pattern.startswith(("/", "~"))
                        or ".." in pattern
                        or "\\" in pattern
                        or "\0" in pattern
                        for pattern in patterns
                    )
                ):
                    raise McpError("INVALID_ARGUMENT")
        paths = {}
        for field in KEYS & arguments.keys():
            item = arguments[field]
            if field == "paths":
                if not isinstance(item, list) or not 1 <= len(item) <= 3:
                    raise McpError("INVALID_ARGUMENT")
                paths[field] = [private_path(path) for path in item]
            else:
                paths[field] = private_path(item)
        if remote in WRITE:
            if not self.approved or not self.run.task or self.run.task.kind != "modify_files":
                raise McpError("MCP_APPROVAL_REQUIRED")
            return await self.write(executor, row, arguments, paths)
        folder = await self.mirror()
        mapped = dict(arguments)
        for field, path in paths.items():
            mapped[field] = [str(folder / item) for item in path] if field == "paths" else str(folder / path)
        if remote in {"read_text_file", "read_multiple_files"}:
            targets = paths.get("paths") or [paths.get("path")]
            if any(not path or not (folder / path).is_file() for path in targets):
                raise McpError("PATH_NOT_FOUND")
        if remote == "list_allowed_directories":
            await self.manager.call(row, mapped)
            return {"directories": ["."], "snapshot_truncated": self.truncated}
        result = await self.manager.call(row, mapped)
        raw = "\n".join(block["text"] for block in result.get("content", []) if block.get("type") == "text")
        raw = raw.replace(str(folder) + "/", "").replace(str(folder), ".")
        if remote in {"read_text_file", "read_multiple_files"}:
            records = []
            for path in targets:
                snapshot = (folder / path).read_bytes().decode()
                lines = snapshot.splitlines(keepends=True)
                limit = arguments.get("head", 25) if remote == "read_text_file" else 25
                tail = arguments.get("tail") if remote == "read_text_file" else None
                if type(limit) is not int or (tail is not None and type(tail) is not int):
                    raise McpError("INVALID_ARGUMENT")
                begin = max(0, len(lines) - tail) if tail else 0
                end = len(lines) if tail else min(len(lines), limit)

                def register_read(path=path, snapshot=snapshot):
                    with self.scope.workspace.lock:
                        if self.scope.fd is None or self.scope.workspace.epoch != self.scope.epoch:
                            raise McpError("WORKSPACE_CHANGED")
                        digest = revision(snapshot)
                        if revision(read_raw(self.scope.fd, path)) != digest:
                            raise McpError("REVISION_CONFLICT")
                        self.scope.reads[path] = digest
                        return digest

                digest = await run_blocking(register_read)
                page = {
                    "path": path,
                    "revision": digest,
                    "start_line": begin + 1,
                    "end_line": end,
                    "total_lines": len(lines),
                    "truncated": begin > 0 or end < len(lines),
                    "next_start_line": end + 1 if end < len(lines) else None,
                    "content": clip("".join(lines[begin:end]), 1800),
                }
                self.run.references.append(path)
                executor.record("read_file", {"path": path}, page, "mcp_evidence")
                records.append({key: value for key, value in page.items() if key != "content"})
            return {
                "content": clip(raw, 4200),
                "files": records,
                "snapshot_truncated": self.truncated or len(raw.encode()) > 4200,
            }
        if remote == "list_directory":
            entries = []
            for line in raw.splitlines()[:100]:
                kind, _, name = line.partition("] ")
                if kind in {"[FILE", "[DIR"} and name:
                    path = f"{paths.get('path', '')}/{name}".lstrip("/")
                    entries.append({"path": path, "directory": kind == "[DIR"})
            executor.record("list_directory", {"path": paths.get("path", "")}, {"entries": entries}, "mcp_evidence")
        if remote == "search_files":
            matches = []
            for line in raw.splitlines()[:30]:
                candidate = private_path(line)
                if candidate and (folder / candidate).is_file():
                    matches.append({"path": candidate})
            executor.record(
                "search_files",
                {"query": arguments.get("pattern", ""), "path": paths.get("path", ""), "mode": "mcp_glob"},
                {"matches": matches, "scan_truncated": self.truncated or len(raw.splitlines()) > 30},
                "mcp_evidence",
            )
        return {"content": clip(raw), "snapshot_truncated": self.truncated or len(raw.encode()) > 6000}

    async def write(self, executor, row, arguments, paths):
        name = row["mcp_name"]
        path = paths.get("path", paths.get("source"))
        if not path:
            raise McpError("INVALID_ARGUMENT")
        original = None
        expected = arguments.get("expected_revision")
        if name in {"edit_file", "move_file"}:
            folder = await self.mirror()
            if not (folder / path).is_file():
                raise McpError("PATH_NOT_FOUND")
            original = (folder / path).read_bytes().decode()
            if (
                not isinstance(expected, str)
                or self.scope.reads.get(path) != expected
                or revision(original) != expected
            ):
                raise McpError("READ_REQUIRED")
        if name == "write_file" and (
            not isinstance(arguments.get("content"), str) or SECRET.search(arguments["content"])
        ):
            raise McpError("INVALID_ARGUMENT")
        with TemporaryDirectory(prefix="change-", dir=self.manager.sandbox.name) as workspace:
            private = Path(workspace).resolve()
            staging = private / path
            staging.parent.mkdir(parents=True, exist_ok=True)
            if original is not None:
                staging.write_bytes(original.encode())
            mapped = {key: value for key, value in arguments.items() if key != "expected_revision"}
            for field, value in paths.items():
                mapped[field] = str(private / value)
            if "destination" in paths:
                if not paths["destination"]:
                    raise McpError("INVALID_ARGUMENT")
                (private / paths["destination"]).parent.mkdir(parents=True, exist_ok=True)
            result = await self.manager.call(row, mapped)
            await self.manager.authorize(row)
            if name == "create_directory":
                return await self.apply(executor, "create_directory", {"path": path})
            if name == "move_file":
                return await self.apply(
                    executor,
                    "move_file",
                    {
                        "path": path,
                        "destination": paths["destination"],
                        "expected_revision": expected,
                    },
                )
            if name == "edit_file" and arguments.get("dryRun") is True:
                return {"preview": clip(json.dumps(result, ensure_ascii=False).replace(str(private) + "/", ""))}
            if not staging.is_file() or staging.stat().st_size > 262144:
                raise McpError("MCP_RESULT_LIMIT")
            content = staging.read_bytes().decode()
            if SECRET.search(content):
                raise McpError("ACCESS_DENIED")
            if name == "write_file":
                result = await self.apply(executor, "create_file", {"path": path, "content": content})
            elif original and original != content:
                result = await self.apply(
                    executor,
                    "edit_file",
                    {
                        "path": path,
                        "old_text": original,
                        "new_text": content,
                        "expected_revision": expected,
                    },
                )
            elif original == content:
                return {"path": path, "unchanged": True}
            else:
                result = await self.apply(
                    executor,
                    "append_file",
                    {
                        "path": path,
                        "content": content,
                        "expected_revision": expected,
                    },
                )
            if result.get("verified"):
                result["diff"] = clip(
                    "".join(
                        difflib.unified_diff(
                            (original or "").splitlines(keepends=True),
                            content.splitlines(keepends=True),
                            fromfile=path if original is not None else "/dev/null",
                            tofile=path,
                        )
                    )
                )
            return result
