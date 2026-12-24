import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services.tools import FINISH
from app.services.workspace import relative


class Task(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["chat", "list_files", "find_files", "inspect_files", "modify_files"]
    objective: str = Field(min_length=1, max_length=300)

    @property
    def explores(self):
        return self.kind in ("list_files", "find_files", "inspect_files")

    @staticmethod
    def finish_tool():
        return FINISH.schema("finish_exploration")

    def finish(self, args, events):
        args = FINISH.arguments.model_validate(args).model_dump()
        if not args["answer"].strip():
            raise ValueError("Supply a nonempty answer")
        files = [relative(path) for path in args["files"]]
        info = evidence(events)
        reads = {r["path"] for r in info["files_read"]}
        if any(p not in reads and not (self.kind == "list_files" and p in info["listed_paths"]) for p in files):
            raise ValueError("Cite only actual paths read in this task; inspect candidates first")
        outcome = args["outcome"]
        if outcome == "found":
            if not files and not (self.kind == "list_files" and info["listed_directories"]):
                raise ValueError("Found requires grounded paths or an actually listed empty directory")
            if self.kind == "find_files" and not set(files) & (set(info["candidates"]) | set(info["listed_paths"])):
                raise ValueError("Find a candidate with search or directory listing, then read it")
            status = "completed"
        elif outcome == "not_found":
            if files or info["complete_search_count"] < 2 or info["candidates"]:
                raise ValueError("Broaden search at least twice; inspect existing candidates")
            status = "not_found"
        elif outcome == "needs_clarification":
            if self.kind == "list_files":
                valid = bool(info["listed_directories"])
            else:
                valid = len(info["searches"]) >= 2 and (not info["candidates"] or bool(reads & set(info["candidates"])))
            if not valid:
                raise ValueError("Search alternatives and inspect candidates before asking a specific question")
            status = "needs_clarification"
        else:
            raise ValueError("Invalid exploration outcome")
        return self.model_dump() | {"status": status, "files": files, "answer": args["answer"], "evidence": info}

    def failed(self, events, reason):
        info = evidence(events)
        files = list(dict.fromkeys(read["path"] for read in info["files_read"]))
        return self.model_dump() | {"status": "failed", "files": files, "reason": reason, "evidence": info}


def evidence(events):
    reads = []
    candidates = set()
    searches = {}
    complete_searches = set()
    listed = set()
    directories = set()
    for event in events:
        result = event.get("result", {})
        if "error" in result or result.get("reused") is True:
            continue
        name = event["name"]
        if name == "read_file" and (result.get("content") or result.get("total_lines") == 0):
            reads.append({key: result.get(key) for key in ("path", "start_line", "end_line", "truncated", "revision")})
        if name == "search_files":
            args = event["arguments"]
            key = (args.get("query", "").strip().casefold(), args.get("mode", "name"), args.get("path", ""))
            searches[json.dumps(args, sort_keys=True)] = args
            if not result.get("scan_truncated") and not result.get("next_offset") and not args.get("offset"):
                complete_searches.add(key)
            candidates.update(m["path"] for m in result.get("matches", []))
        if name == "list_directory":
            directories.add(event.get("arguments", {}).get("path", ""))
            listed.update(m["path"] for m in result.get("entries", []))
    return {
        "files_read": reads,
        "candidates": sorted(candidates),
        "searches": list(searches.values()),
        "complete_search_count": len(complete_searches),
        "listed_paths": sorted(listed),
        "listed_directories": sorted(directories),
        "scope": "Selected workspace only; ignore rules and file/read/result limits apply. Not repository-wide absence proof.",
    }
