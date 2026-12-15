import regex

PATTERN = regex.compile(
    r"(?i)/?(?:[\p{L}\p{N}_@.-]+/)*[\p{L}\p{N}_@-]+\.(?:markdown|json|toml|yaml|html|java|lock|tsx|jsx|css|sql|txt|cpp|yml|md|ts|js|rs|py|sh|go|c|h)"
)


def named_file(text):
    match = PATTERN.search(text)
    return match.group() if match else None


def explicit_read(text):
    lower = text.lower()
    if any(
        word in lower
        for word in (
            "수정",
            "바꿔",
            "변경",
            "고쳐",
            "삭제",
            "생성",
            "만들",
            "이동",
            "설명",
            "분석",
            "요약",
            "추가",
            "붙여",
            "덧붙",
            "남겨",
            "edit",
            "modify",
            "delete",
            "create",
            "explain",
            "summar",
            "append",
            "insert",
            "write",
            "rename",
            "move",
        )
    ):
        return False
    filename = named_file(text)
    return (
        "읽" in text
        or "read" in lower
        or (filename is not None and not text.replace(filename, "", 1).strip(" `\"'.,?!\n\t"))
    )


def read_named(scope, requested, model):
    events = []

    def response(content, refs=None):
        return {
            "model": model,
            "done": True,
            "source": "workspace_file_reader",
            "workspace": scope.workspace.status() if scope else {"enabled": False, "selected": False, "root": None},
            "message": {"role": "assistant", "content": content},
            "tool_events": events,
            "references_read": refs or [],
            "skill": None,
        }

    if not scope:
        return response("이 서버에는 PC 파일 도구가 연결되어 있지 않습니다. Tauri 앱으로 실행해 주세요.")
    if scope.fd is None:
        return response("선택된 프로젝트 폴더가 없습니다. 앱에서 폴더를 선택해 주세요.")
    if requested.startswith(scope.root + "/"):
        requested = requested[len(scope.root) + 1 :]
    selected = requested

    def run(name, args):
        result = scope.execute(name, args)
        events.append({"name": name, "arguments": args, "result": result, "source": "application"})
        return result

    result = run("read_file", {"path": selected, "max_lines": 120})
    if "error" in result:
        found = run("search_files", {"query": requested.rsplit("/", 1)[-1], "mode": "name"})
        candidates = found.get("matches", [])
        if not candidates:
            return response(f"선택 폴더에서 `{requested}`를 찾지 못했습니다. 실제 오류: {result['error']}")
        if candidates[0]["score"] > 20 or (len(candidates) > 1 and candidates[1]["score"] < candidates[0]["score"] + 5):
            return response(
                "유사한 파일 후보가 있습니다. 경로를 선택해 주세요.\n"
                + "\n".join(f"- `{c['path']}`" for c in candidates)
            )
        selected = candidates[0]["path"]
        result = run("read_file", {"path": selected, "max_lines": 120})
    if "content" not in result:
        return response(f"`{selected}` 조회 실패: {result.get('error')}")
    content = "\n".join(f"{i}: {line}" for i, line in enumerate(result["content"].splitlines(), result["start_line"]))
    fence = "`" * max(3, 1 + max((len(m.group()) for m in regex.finditer(r"`+", content)), default=0))
    note = f"요청한 `{requested}` 대신 실제 검색된 `{selected}`를 읽었습니다.\n\n" if selected != requested else ""
    partial = " 아래는 일부이며 다음 줄 범위를 지정해 읽을 수 있습니다." if result["truncated"] else ""
    return response(
        f"{note}`{selected}` 파일을 실제로 읽었습니다.{partial}\n\n{fence}text\n{content}\n{fence}", [selected]
    )
