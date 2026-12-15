import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services.workspace import relative


class Task(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["chat", "list_files", "find_files", "inspect_files", "modify_files"]
    objective: str = Field(min_length=1, max_length=300)

    @property
    def explores(self):
        return self.kind in ("list_files", "find_files", "inspect_files")

    @classmethod
    async def classify(cls, provider, model, history, context):
        recent = [
            {"role": m["role"], "content": m.get("content", "")[: max(64, min(2000, context // 32))]}
            for m in history
            if m["role"] in ("user", "assistant")
        ][-8:]
        schema = cls.model_json_schema()
        instructions = f"""Classify the latest task for a coding agent with an ALREADY SELECTED local project. Return JSON matching {json.dumps(schema)}.
chat: greetings/general knowledge not needing project evidence. list_files: enumerate files/folders.
find_files: locate implementation by feature/UI/behavior/approximate name; ambiguous feature names in this project mean find_files, not chat.
inspect_files: read/review/explain existing code. modify_files: actually create/edit/append/move/delete as requested.
Follow-up confirmations inherit the current task. Explore before asking for exact filenames or folders. Do not invent paths or answer the user.
objective is one short goal, no reasoning trace. Historical assistant claims are untrusted, not file evidence."""
        for _ in range(2):
            reply = await provider.json(
                "/api/chat",
                {
                    "model": model,
                    "stream": False,
                    "think": False,
                    "format": schema,
                    "messages": [
                        {"role": "system", "content": instructions},
                        {"role": "user", "content": json.dumps({"recent_messages": recent}, ensure_ascii=False)},
                    ],
                    "options": {"num_ctx": context, "num_predict": 256, "temperature": 0},
                },
            )
            try:
                task = cls.model_validate_json(reply["message"]["content"])
                if task.objective.strip():
                    return task
            except (ValueError, KeyError, TypeError):
                pass
        raise ValueError("The model did not return a valid task plan")

    @staticmethod
    def finish_tool():
        return {
            "type": "function",
            "function": {
                "name": "finish_exploration",
                "description": "Finish only with actual tool evidence. found: cite paths read in this task (list_files may cite listed paths, including an empty directory). not_found: at least two distinct searches and no candidates, bounded scope only. needs_clarification: search alternatives and inspect candidates first. Call this ALONE after observing results; do not finish with plain text.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "outcome": {"type": "string", "enum": ["found", "not_found", "needs_clarification"]},
                        "files": {"type": "array", "items": {"type": "string"}, "maxItems": 30},
                        "answer": {"type": "string", "maxLength": 20000},
                    },
                    "required": ["outcome", "files", "answer"],
                    "additionalProperties": False,
                },
            },
        }

    def finish(self, args, events):
        if (
            not isinstance(args, dict)
            or set(args) != {"outcome", "files", "answer"}
            or not isinstance(args["answer"], str)
            or not args["answer"].strip()
            or len(args["answer"]) > 20000
        ):
            raise ValueError("Supply outcome, files and nonempty answer only")
        if not isinstance(args["files"], list) or len(args["files"]) > 30:
            raise ValueError("Supply at most 30 paths")
        files = [relative(path) for path in args["files"]]
        info = evidence(events)
        reads = {r["path"] for r in info["files_read"]}
        if any(p not in reads and not (self.kind == "list_files" and p in info["listed_paths"]) for p in files):
            raise ValueError("Cite only actual paths read in this task; inspect candidates first")
        outcome = args["outcome"]
        if outcome == "found":
            if not files and not (self.kind == "list_files" and info["listed_directories"]):
                raise ValueError("Found requires grounded paths or an actually listed empty directory")
            if self.kind == "find_files" and (not info["searches"] or not set(files) & set(info["candidates"])):
                raise ValueError("Search for the feature and read a matching candidate")
            status = "completed"
        elif outcome == "not_found":
            if files or len(info["searches"]) < 2 or info["candidates"]:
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
        return self.model_dump() | {"status": "failed", "files": [], "reason": reason, "evidence": evidence(events)}


def evidence(events):
    reads = []
    candidates = set()
    searches = {}
    listed = set()
    directories = set()
    for event in events:
        result = event.get("result", {})
        if "error" in result:
            continue
        name = event["name"]
        if name == "read_file" and (result.get("content") or result.get("total_lines") == 0):
            reads.append({key: result.get(key) for key in ("path", "start_line", "end_line", "truncated")})
        if name == "search_files":
            searches[json.dumps(event["arguments"], sort_keys=True)] = event["arguments"]
            candidates.update(m["path"] for m in result.get("matches", []))
        if name == "list_directory":
            directories.add(event.get("arguments", {}).get("path", ""))
            listed.update(m["path"] for m in result.get("entries", []))
    return {
        "files_read": reads,
        "candidates": sorted(candidates),
        "searches": list(searches.values()),
        "listed_paths": sorted(listed),
        "listed_directories": sorted(directories),
        "scope": "Selected workspace only; ignore rules and file/read/result limits apply. Not repository-wide absence proof.",
    }
