"""Native-granted, descriptor-relative filesystem tools; no shell execution."""

import contextlib
import errno
import hashlib
import hmac
import json
import os
import stat
import threading
import time
import uuid
from pathlib import Path

import regex
from pathspec import GitIgnoreSpec
from pydantic import ValidationError

from app.services.tools import WORKSPACE_TOOLS

LIMIT = 262144
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def revision(text):
    return hashlib.sha256(text.encode()).hexdigest()


def relative(path, hidden=False):
    if (
        not isinstance(path, str)
        or len(path.encode()) > 4096
        or "\0" in path
        or path.startswith("/")
        or ".." in path.split("/")
    ):
        raise ValueError("Path is outside selected workspace")
    parts = [part for part in path.split("/") if part and part != "."]
    if not hidden and any(
        p.startswith(".") or p in ("node_modules", "target", "dist", ".venv") or p.endswith((".key", ".pem"))
        for p in parts
    ):
        raise ValueError("Path is outside selected workspace")
    return "/".join(parts)


@contextlib.contextmanager
def directory_fd(root, path=""):
    current = os.dup(root)
    try:
        for part in path.split("/"):
            if part:
                child = os.open(part, DIR_FLAGS, dir_fd=current)
                os.close(current)
                current = child
        yield current
    finally:
        os.close(current)


@contextlib.contextmanager
def parent_fd(root, path):
    parent, _, name = path.rpartition("/")
    if not name:
        raise ValueError("Provide a file path")
    with directory_fd(root, parent) as fd:
        yield fd, name


def read_raw(root, path, limit=LIMIT):
    with parent_fd(root, path) as (parent, name):
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("Not a regular file")
            chunks = []
            size = 0
            while size <= limit:
                data = os.read(fd, min(65536, limit + 1 - size))
                if not data:
                    break
                chunks.append(data)
                size += len(data)
            raw = b"".join(chunks)
            if len(raw) > limit or b"\0" in raw:
                raise ValueError("Only UTF-8 text files up to the file size limit are supported")
            return raw.decode("utf-8")
        finally:
            os.close(fd)


def score(path, query):
    name = path.rsplit("/", 1)[-1].lower()
    query = query.rsplit("/", 1)[-1].lower()
    if name == query:
        return 0
    a, _, ext = name.rpartition(".") if "." in name else (name, "", "")
    b, _, requested = query.rpartition(".") if "." in query else (query, "", "")
    if requested and requested != ext:
        return None
    a = "".join(c for c in a if c.isalnum())
    b = "".join(c for c in b if c.isalnum())
    if not a or not b or max(len(a), len(b)) > 128:
        return None
    if a == b:
        return 3
    if a.rstrip("s") == b.rstrip("s"):
        return 6
    previous = list(range(len(b) + 1))
    for i, char in enumerate(a):
        current = [i + 1]
        for j, other in enumerate(b):
            current.append(min(current[-1] + 1, previous[j + 1] + 1, previous[j] + (char != other)))
        previous = current
    distance = previous[-1]
    length = max(len(a), len(b))
    tolerance = 0 if length < 4 else 1 if length < 8 else 2
    if distance <= tolerance:
        return 10 + distance * 5
    if a in b or b in a:
        return 25 + min(abs(len(a.encode()) - len(b.encode())), 20)
    return None


class Workspace:
    def __init__(self, token=None):
        self.token = token if token and len(token) >= 32 else None
        self.root = None
        self.fd = None
        self.epoch = 0
        self.lock = threading.RLock()
        self.tickets = {}

    def status(self):
        return {
            "enabled": bool(self.token),
            "selected": self.root is not None,
            "root": self.root,
            "workspace_id": self.epoch,
        }

    def native(self, token):
        return bool(self.token) and hmac.compare_digest(self.token.encode(), token.encode())

    def select(self, path):
        root = str(Path(path).resolve(strict=True)) if path is not None else None
        fd = os.open(root, DIR_FLAGS) if root else None
        with self.lock:
            previous = self.fd
            self.root, self.fd = root, fd
            self.epoch += 1
            self.tickets.clear()
            if previous is not None:
                os.close(previous)

    def issue(self):
        with self.lock:
            self.tickets = {key: value for key, value in self.tickets.items() if time.monotonic() - value[1] < 60}
            if len(self.tickets) >= 64:
                raise ValueError("Too many desktop tickets")
            ticket = str(uuid.uuid4())
            self.tickets[ticket] = (self.epoch, time.monotonic())
            return ticket

    def claim(self, ticket):
        with self.lock:
            value = self.tickets.pop(ticket, None)
            if not value or value[0] != self.epoch or time.monotonic() - value[1] > 60:
                raise ValueError("Invalid, expired or consumed desktop ticket")
            return Scope(self, os.dup(self.fd) if self.fd is not None else None, self.root, self.epoch)

    def close(self):
        self.select(None)


class Scope:
    def __init__(self, workspace, fd, root, epoch):
        self.workspace, self.fd, self.root, self.epoch = workspace, fd, root, epoch
        self.reads = {}
        self.applied = {}

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def execute(self, name, args, previous_read=None):
        with self.workspace.lock:
            try:
                if self.epoch != self.workspace.epoch:
                    raise ValueError("WORKSPACE_CHANGED: Workspace changed during operation")
                if self.fd is None and name != "get_system_info":
                    raise ValueError("Select a project folder in the app first")
                tool = WORKSPACE_TOOLS.get(name)
                if tool is None:
                    raise ValueError("Unknown workspace tool")
                args = tool.arguments.model_validate(args).model_dump()
                result = self.run(name, args, previous_read)
                if name == "read_file":
                    self.reads[result["path"]] = result["revision"]
                if any(result.get(k) is True for k in ("created", "updated", "moved", "deleted", "restored")):
                    path = result.get("destination", result["path"])
                    try:
                        if result.get("deleted"):
                            with parent_fd(self.fd, path) as (parent, leaf):
                                try:
                                    os.stat(leaf, dir_fd=parent, follow_symlinks=False)
                                    verified = False
                                except FileNotFoundError:
                                    verified = True
                        elif name == "create_directory":
                            with directory_fd(self.fd, path):
                                verified = True
                        else:
                            verified = revision(read_raw(self.fd, path)) == result["revision"]
                    except (OSError, ValueError):
                        verified = False
                    result["verified"] = verified
                    if not verified:
                        result["verification_error"] = "Post-write verification failed"
                return result
            except (ValueError, OSError, UnicodeError, TimeoutError, regex.error) as error:
                message = str(error)
                if isinstance(error, ValidationError):
                    message = "Invalid arguments for workspace tool"
                code = next(
                    (
                        code
                        for code in (
                            "TEXT_NOT_FOUND",
                            "AMBIGUOUS_MATCH",
                            "REVISION_CONFLICT",
                            "READ_REQUIRED",
                            "WORKSPACE_CHANGED",
                        )
                        if code in message
                    ),
                    None,
                )
                if code is None:
                    if isinstance(error, NotADirectoryError):
                        code = "NOT_A_DIRECTORY"
                        message = "Use a directory path from the listing, not a file."
                    elif name == "create_directory" and isinstance(error, FileExistsError):
                        code = "ALREADY_EXISTS"
                    elif isinstance(error, FileNotFoundError):
                        code = "PATH_NOT_FOUND"
                    elif (
                        isinstance(error, PermissionError)
                        or (isinstance(error, OSError) and error.errno == errno.ELOOP)
                        or message == "Path is outside selected workspace"
                    ):
                        code = "ACCESS_DENIED"
                    else:
                        code = "INVALID_ARGUMENT"
                return {
                    "error": message,
                    "message": message,
                    "code": code,
                    "retryable": code
                    in (
                        "TEXT_NOT_FOUND",
                        "AMBIGUOUS_MATCH",
                        "REVISION_CONFLICT",
                        "READ_REQUIRED",
                        "PATH_NOT_FOUND",
                        "NOT_A_DIRECTORY",
                    ),
                    "path": args.get("path") if isinstance(args, dict) else None,
                }

    def run(self, name, args, previous_read=None):
        if name == "get_system_info":
            import platform

            return {
                "os": platform.system().lower(),
                "architecture": platform.machine(),
                "logical_cpus": os.cpu_count(),
                "workspace_selected": self.fd is not None,
                "access": "selected workspace only",
            }
        if name == "restore_file":
            return self.restore(args)
        if name == "search_files":
            return self.search(args)
        path = relative(args.get("path"))
        if name == "list_directory":
            entries = []
            count = 0
            with directory_fd(self.fd, path) as fd:
                for count, item in enumerate(os.scandir(fd)):
                    if count >= 10000:
                        break
                    try:
                        child = relative(f"{path}/{item.name}".lstrip("/"))
                    except ValueError:
                        continue
                    if item.is_symlink():
                        continue
                    entries.append({"path": child, "directory": item.is_dir(follow_symlinks=False)})
            entries.sort(key=lambda entry: (not entry["directory"], entry["path"]))
            offset, limit = args["offset"], args["limit"]
            end = offset + limit
            return {
                "entries": entries[offset:end],
                "limit": limit,
                "next_offset": end if end < len(entries) else None,
                "scan_truncated": count >= 10000,
            }
        if name == "read_file":
            start, limit = args["start_line"], args["max_lines"]
            text = read_raw(self.fd, path)
            current_revision = revision(text)
            if previous_read and previous_read["revision"] == current_revision:
                return previous_read
            lines = text.splitlines(keepends=True)
            begin = min(start - 1, len(lines))
            end = begin
            content = ""
            for line in lines[begin : begin + limit]:
                if content and len((content + line).encode()) > 6000:
                    break
                content += line
                end += 1
            return {
                "path": path,
                "content": content,
                "start_line": begin + 1,
                "end_line": end,
                "total_lines": len(lines),
                "truncated": begin > 0 or end < len(lines),
                "next_start_line": end + 1 if end < len(lines) else None,
                "revision": current_revision,
            }
        if not path:
            raise ValueError("Provide a file path")
        if name == "create_directory":
            with parent_fd(self.fd, path) as (parent, leaf):
                os.mkdir(leaf, dir_fd=parent)
            return {"path": path, "created": True}
        if name == "create_file":
            self.save(path, args.get("content"), None)
            return {"path": path, "created": True, "revision": revision(args["content"])}
        cache = json.dumps(args, sort_keys=True, ensure_ascii=False)
        if name == "append_file" and cache in self.applied:
            return dict(self.applied[cache])
        expected = args.get("expected_revision")
        if self.reads.get(path) != expected or not isinstance(expected, str):
            raise ValueError("READ_REQUIRED: Read this path in the current workspace task before modifying")
        current = read_raw(self.fd, path)
        if revision(current) != expected:
            raise ValueError("REVISION_CONFLICT: file changed; read again")
        if name in ("edit_file", "append_file"):
            if name == "edit_file":
                old, new = args.get("old_text"), args.get("new_text")
                if not isinstance(old, str) or not old or not isinstance(new, str):
                    raise ValueError("Provide nonempty old_text and string new_text")
                count = current.count(old)
                if count != 1:
                    raise ValueError(
                        "TEXT_NOT_FOUND: old_text does not match"
                        if count == 0
                        else "AMBIGUOUS_MATCH: old_text matches multiple blocks"
                    )
                updated = current.replace(old, new, 1)
            else:
                content = args.get("content")
                if not isinstance(content, str):
                    raise ValueError("Provide content as a string")
                updated = current + content
            self.validate_text(updated)
            backup = self.backup(path, current)
            self.save(path, updated, expected)
            result = {"path": path, "updated": True, "revision": revision(updated), "backup_id": backup}
            if name == "append_file":
                self.applied[cache] = dict(result)
            return result
        backup = self.backup(path, current)
        if name == "delete_file":
            self.remove(path, expected)
            return {"path": path, "deleted": True, "backup_id": backup}
        destination = relative(args.get("destination"))
        self.save(destination, current, None)
        try:
            with parent_fd(self.fd, path) as (parent, leaf):
                mode = stat.S_IMODE(os.stat(leaf, dir_fd=parent, follow_symlinks=False).st_mode)
            with parent_fd(self.fd, destination) as (parent, leaf):
                fd = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
                try:
                    os.fchmod(fd, mode)
                finally:
                    os.close(fd)
            self.remove(path, expected)
        except BaseException:
            self.remove(destination, revision(current))
            raise
        return {
            "path": path,
            "destination": destination,
            "moved": True,
            "revision": revision(current),
            "backup_id": backup,
        }

    def validate_text(self, text):
        if not isinstance(text, str) or "\0" in text or len(text.encode()) > LIMIT:
            raise ValueError("File must be UTF-8 text up to 256 KiB")

    def backup(self, path, text):
        try:
            os.mkdir(".mac-ai-history", mode=0o700, dir_fd=self.fd)
        except FileExistsError:
            pass
        with directory_fd(self.fd, ".mac-ai-history") as history:
            name = f"change-{uuid.uuid4()}.json"
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=history)
            with os.fdopen(fd, "wb") as file:
                file.write(json.dumps({"path": path, "content": text}, ensure_ascii=False).encode())
                file.flush()
                os.fsync(file.fileno())
        return name

    def save(self, path, text, expected):
        self.validate_text(text)
        with parent_fd(self.fd, path) as (parent, leaf):
            temp = f".mac-ai-write-{uuid.uuid4()}"
            try:
                fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
                with os.fdopen(fd, "wb") as file:
                    if expected is not None:
                        os.fchmod(
                            file.fileno(), stat.S_IMODE(os.stat(leaf, dir_fd=parent, follow_symlinks=False).st_mode)
                        )
                    file.write(text.encode())
                    file.flush()
                    os.fsync(file.fileno())
                if expected is None:
                    os.link(temp, leaf, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
                else:
                    if revision(read_raw(parent, leaf)) != expected:
                        raise ValueError("REVISION_CONFLICT: changed before commit")
                    os.replace(temp, leaf, src_dir_fd=parent, dst_dir_fd=parent)
            finally:
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(temp, dir_fd=parent)

    def remove(self, path, expected):
        with parent_fd(self.fd, path) as (parent, leaf):
            if revision(read_raw(parent, leaf)) != expected:
                raise ValueError("REVISION_CONFLICT: changed before removal")
            os.unlink(leaf, dir_fd=parent)

    def restore(self, args):
        identifier = args.get("change_id")
        if not isinstance(identifier, str) or not regex.fullmatch(r"change-[A-Za-z0-9-]+\.json", identifier):
            raise ValueError("Invalid backup identifier")
        data = json.loads(read_raw(self.fd, f".mac-ai-history/{identifier}", 2 * 1024 * 1024))
        if (
            not isinstance(data, dict)
            or not isinstance(data.get("path"), str)
            or not isinstance(data.get("content"), str)
        ):
            raise ValueError("Invalid backup content")
        path = relative(data["path"])
        expected = args.get("expected_current_revision")
        try:
            current = read_raw(self.fd, path)
        except FileNotFoundError:
            current = None
        if current is not None:
            if not expected or self.reads.get(path) != expected:
                raise ValueError("READ_REQUIRED: Read current path before restoring")
            if revision(current) != expected:
                raise ValueError("REVISION_CONFLICT: restore target changed")
            backup = self.backup(path, current)
        else:
            if expected != "":
                raise ValueError("REVISION_CONFLICT: restore target is missing")
            backup = None
        self.save(path, data["content"], expected if current is not None else None)
        return {"path": path, "restored": True, "revision": revision(data["content"]), "backup_id": backup}

    def search(self, args):
        query = args.get("query")
        mode = args.get("mode", "name")
        prefix = relative(args.get("path", ""))
        if (
            not isinstance(query, str)
            or not query.strip()
            or len(query.encode()) > 256
            or mode not in ("name", "content", "regex")
        ):
            raise ValueError("Invalid search query or mode")
        sensitive = args.get("case_sensitive", False)
        if type(sensitive) is not bool:
            raise ValueError("case_sensitive must be boolean")
        pattern = regex.compile(query if mode == "regex" else regex.escape(query), 0 if sensitive else regex.IGNORECASE)
        matches = []
        scanned = 0
        size = 0
        skipped = 0
        truncated = False
        deadline = time.monotonic() + 3

        def rules(fd, base, inherited):
            try:
                text = read_raw(fd, ".gitignore", 65536)
                return inherited + [(base, GitIgnoreSpec.from_lines(text.splitlines()))]
            except (OSError, ValueError):
                return inherited

        with directory_fd(self.fd, prefix) as start:
            inherited = []
            segments = prefix.split("/") if prefix else []
            for i in range(len(segments)):
                parent = "/".join(segments[:i])
                with directory_fd(self.fd, parent) as fd:
                    inherited = rules(fd, parent, inherited)
            stack = [(os.dup(start), prefix, inherited)]
            try:
                while stack:
                    fd, base, inherited = stack.pop()
                    try:
                        current_rules = rules(fd, base, inherited)
                        for entry in os.scandir(fd):
                            scanned += 1
                            if scanned > 10000 or time.monotonic() > deadline:
                                truncated = True
                                break
                            path = f"{base}/{entry.name}".lstrip("/")
                            try:
                                relative(path)
                            except ValueError:
                                continue
                            if entry.is_symlink():
                                continue
                            is_dir = entry.is_dir(follow_symlinks=False)
                            ignored = False
                            for root, spec in current_rules:
                                local = path[len(root) + 1 :] if root else path
                                match = spec.check_file(local + ("/" if is_dir else ""))
                                if match.include is not None:
                                    ignored = match.include
                            if ignored:
                                continue
                            if is_dir:
                                try:
                                    stack.append((os.open(entry.name, DIR_FLAGS, dir_fd=fd), path, current_rules))
                                except OSError:
                                    truncated = True
                                continue
                            if mode == "name":
                                value = score(path, query)
                                if value is not None:
                                    matches.append(
                                        {"path": path, "score": value, "match": "exact" if value == 0 else "similar"}
                                    )
                            else:
                                try:
                                    text = read_raw(fd, entry.name)
                                except (OSError, ValueError):
                                    skipped += 1
                                    continue
                                if size + len(text.encode()) > 4 * 1024 * 1024:
                                    truncated = True
                                    break
                                size += len(text.encode())
                                hits = 0
                                for line, content in enumerate(text.splitlines(), 1):
                                    if time.monotonic() > deadline:
                                        truncated = True
                                        break
                                    if pattern.search(content, timeout=0.02):
                                        matches.append({"path": path, "line": line, "text": content[:200]})
                                        hits += 1
                                        if hits >= 3:
                                            break
                        if truncated:
                            break
                    finally:
                        os.close(fd)
            finally:
                for fd, _, _ in stack:
                    os.close(fd)
        matches.sort(key=lambda m: (m.get("score", 0), m["path"], m.get("line", 0)))
        offset, limit = args["offset"], args["limit"]
        end = offset + limit
        return {
            "matches": matches[offset:end],
            "limit": limit,
            "next_offset": end if end < len(matches) else None,
            "matched_count": len(matches),
            "scan_truncated": truncated,
            "result_truncated": end < len(matches),
            "scanned_files": scanned,
            "scanned_bytes": size,
            "skipped_files": skipped,
        }
