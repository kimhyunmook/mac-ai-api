import csv
import json
from contextlib import closing
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.datasets.service import validate

Category = Literal[
    "function_calling",
    "agent_trajectory",
    "instruction_tuning",
    "code_generation",
    "code_reasoning",
    "korean_instruction",
    "custom",
]
ROLES = {"human": "user", "gpt": "assistant", "model": "assistant", "function": "tool"}
STRUCTURED = {"function_calling", "agent_trajectory"}


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["auto", "messages", "pair"] = "auto"
    messages: str = Field(default="messages", min_length=1, max_length=80)
    prompt: str = Field(default="instruction", min_length=1, max_length=80)
    context: str = Field(default="input", max_length=80)
    answer: str = Field(default="output", min_length=1, max_length=80)
    tools: str = Field(default="tools", max_length=80)
    filter_column: str = Field(default="", max_length=80)
    contains: str = Field(default="", max_length=200)


def rows(path: Path):
    match path.suffix:
        case ".jsonl":
            with path.open(encoding="utf-8-sig") as file:
                while line := file.readline(512 * 1024 + 1):
                    oversized = len(line) > 512 * 1024
                    if oversized:
                        while line and not line.endswith("\n"):
                            line = file.readline(512 * 1024 + 1)
                        yield None
                        continue
                    if not line.strip():
                        continue
                    try:
                        yield json.loads(line)
                    except ValueError:
                        yield None
        case ".json":
            if path.stat().st_size > 16 * 1024**2:
                raise ValueError(
                    "단일 JSON 배열은 16 MiB까지 지원합니다. 큰 파일은 JSONL 또는 Parquet를 선택해 주세요."
                )
            try:
                data = json.loads(path.read_text(encoding="utf-8-sig"))
            except ValueError as error:
                raise ValueError("원본 JSON 형식이 올바르지 않습니다.") from error
            if isinstance(data, dict):
                data = next(
                    (data[key] for key in ("rows", "data", "examples") if isinstance(data.get(key), list)), None
                )
            if not isinstance(data, list):
                raise ValueError("JSON 원본에 행 배열이 필요합니다.")
            yield from data
        case ".csv":
            with path.open(encoding="utf-8-sig", newline="") as file:
                yield from csv.DictReader(file)
        case ".parquet":
            import pyarrow.parquet as parquet

            with parquet.ParquetFile(path) as file:
                for batch in file.iter_batches(batch_size=32):
                    yield from batch.to_pylist()


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def parse(value):
    return json.loads(value) if isinstance(value, str) else value


def tool_calls(raw):
    calls = parse(raw)
    if isinstance(calls, dict):
        calls = [calls]
    if not isinstance(calls, list) or not calls:
        raise ValueError("Invalid tool calls")
    result = []
    for call in calls:
        if not isinstance(call, dict):
            raise ValueError("Invalid tool call")
        function = call.get("function", call)
        if not isinstance(function, dict) or not isinstance(function.get("name"), str) or not function["name"]:
            raise ValueError("Invalid tool name")
        args = parse(function.get("arguments", function.get("parameters", {})))
        if not isinstance(args, dict):
            raise ValueError("Invalid tool arguments")
        result.append({"name": function["name"], "arguments": args})
    return {"tool_calls": result}


def normalize(row, rules, category):
    structured = category in STRUCTURED
    raw = row.get(rules.messages)
    if raw is None and rules.mode == "auto":
        raw = row.get("conversations")
    if rules.mode == "messages" or (rules.mode == "auto" and raw is not None):
        raw = parse(raw)
        if not isinstance(raw, list) or not 2 <= len(raw) <= 128:
            raise ValueError("Invalid messages")
    else:
        prompt = row.get(rules.prompt)
        context = row.get(rules.context)
        answer = row.get(rules.answer)
        if rules.mode == "auto":
            if prompt is None:
                prompt = row.get("prompt", row.get("question"))
            if answer is None:
                answer = row.get("response", row.get("answer", row.get("completion")))
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("Missing prompt")
        if isinstance(context, str) and context.strip():
            prompt += "\n\n" + context
        if not isinstance(answer, str) and structured:
            answer = encode(tool_calls(answer))
        raw = [{"role": "user", "content": prompt}, {"role": "assistant", "content": answer}]

    messages = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Invalid message")
        role = item.get("role", item.get("from"))
        role = ROLES.get(role, role)
        text = item.get("content", item.get("value"))
        calls = item.get("tool_calls") or item.get("function_call")
        if structured and role == "assistant" and calls:
            text = (text.strip() + "\n" if isinstance(text, str) and text.strip() else "") + encode(tool_calls(calls))
        if structured and role == "tool":
            role = "user"
            text = encode({"tool_result": text, "name": item.get("name"), "tool_call_id": item.get("tool_call_id")})
        if role not in {"system", "user", "assistant"} or not isinstance(text, str) or not text.strip():
            raise ValueError("Unsupported message")
        if structured and messages and messages[-1]["role"] == role and role != "system":
            messages[-1]["content"] += "\n" + text
        else:
            messages.append({"role": role, "content": text})
    if structured and rules.tools and (tools := row.get(rules.tools)):
        tools = parse(tools)
        if not isinstance(tools, (dict, list)):
            raise ValueError("Invalid tool schema")
        text = encode({"tools": tools})
        if messages[0]["role"] == "system":
            messages[0]["content"] += "\n" + text
        else:
            messages.insert(0, {"role": "system", "content": text})
    return {"messages": messages}


def convert(files, rules, category, limit, cancelled):
    accepted = []
    seen = set()
    used = 0
    stats = {"scanned": 0, "invalid": 0, "duplicates": 0, "filtered": 0, "accepted": 0}
    for path in files:
        with closing(rows(path)) as records:
            for row in records:
                if cancelled.is_set():
                    raise InterruptedError
                stats["scanned"] += 1
                if stats["scanned"] > 250_000:
                    raise ValueError("전처리 범위에 유효한 데이터가 충분하지 않습니다. 파일이나 필터를 좁혀 주세요.")
                if not isinstance(row, dict):
                    stats["invalid"] += 1
                    continue
                if rules.filter_column and rules.contains:
                    if rules.contains.casefold() not in str(row.get(rules.filter_column, "")).casefold():
                        stats["filtered"] += 1
                        continue
                try:
                    item = normalize(row, rules, category)
                    _, hashes = validate([item])
                    digest = next(iter(hashes))
                    if digest in seen:
                        stats["duplicates"] += 1
                        continue
                except (ValueError, TypeError, KeyError, RecursionError):
                    stats["invalid"] += 1
                    continue
                used += len(encode(item).encode())
                if used > 32 * 1024**2:
                    raise ValueError("변환된 데이터가 32 MiB를 초과합니다. 최대 행 수를 줄여 주세요.")
                seen.add(digest)
                accepted.append(item)
                stats["accepted"] += 1
                if len(accepted) >= limit:
                    return accepted, stats
    return accepted, stats
