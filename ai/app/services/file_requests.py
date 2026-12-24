import regex

from app.runtime.activity import tool_activity

PATTERN = regex.compile(
    r"(?i)/?(?:[\p{L}\p{N}_@.-]+/)*[\p{L}\p{N}_@-]+\.(?:markdown|json|toml|yaml|html|java|lock|tsx|jsx|css|sql|txt|cpp|yml|md|ts|js|rs|py|sh|go|c|h)"
)
LITERAL_VALUE = (
    r"""(?:"(?P<double>[^"\r\n]+)"|'(?P<single>[^'\r\n]+)'|`(?P<code>[^`\r\n]+)`|(?P<bare>[\p{L}\p{N}_-]+?))"""
)
APPEND_VERB = r"(?:적어|써|추가해|붙여|작성해|작성화) *(?:봐|줘|주세요)?[.!]?"
READ_CONFIRMATION = " 파일을 실제로 읽었습니다."
APPEND_CONFIRMATION = " 파일 끝에 요청한 내용을 추가했습니다."


def named_file(text):
    match = PATTERN.search(text)
    return match.group() if match else None


def explicit_read(text):
    # Classify the words around the filename, never the “read” in README.
    filename = named_file(text)
    if filename:
        text = regex.sub(r"""[`"']?""" + regex.escape(filename) + r"""[`"']?""", " ", text, count=1)
    command = " ".join(text.strip().strip("`\"'.,?!").casefold().split())
    if not command:
        return filename is not None
    return bool(
        regex.fullmatch(
            r"(?:(?:이 프로젝트(?:의)?|현재 프로젝트(?:의)?) )?(?:파일 ?)?(?:을 ?|를 ?)?"
            r"(?:(?:다시 |그 파일 |그파일 )?(?:읽어 ?(?:봐|줘|주세요|보세요)?|읽기)|"
            r"(?:please )?read(?: (?:this|the) file| file| again)?|read me)",
            command,
        )
    )


def literal_directory(text):
    """Only a complete command with one literal target can skip planning."""
    path = r"""(?P<quote>[`"'])(?P<quoted>[\p{L}\p{N}_.@/ -]+)(?P=quote)|(?P<bare>[\p{L}\p{N}_.@/-]+)"""
    target = rf"(?:{path})"
    command = text.strip()
    match = regex.fullmatch(
        rf"(?:현재 프로젝트에 +|이 프로젝트에 +)?{target} *(?:이?라는 *)?(?:폴더|디렉토리|디렉터리)(?:를)? *"
        r"(?:생성(?:해(?: ?(?:줘|주세요|봐))?|하기)?|만들어(?: ?(?:줘|주세요|봐))?)[.!]?",
        command,
    ) or regex.fullmatch(
        rf"(?i)(?:please +)?(?:create|make) +(?:(?:a|the) +)?(?:folder|directory) +(?:named +)?{target}",
        command,
    )
    if not match:
        return None
    if match["bare"] in {"새", "새로운", "이", "그", "해당", "여기에", "다시", "안"}:
        return None
    return match["quoted"] or match["bare"]


def literal_write(text):
    """Recognize only a whole, unambiguous request with a literal value."""
    filename = named_file(text)
    if not filename:
        return None
    path = regex.escape(filename)
    prefix = rf"(?:이 프로젝트(?:의)? +|현재 프로젝트(?:의)? +)?[`]?{path}[`]?"
    append = regex.fullmatch(
        rf"{prefix} *(?:파일 *)?(?:맨 끝에|마지막에|끝에|에) +{LITERAL_VALUE} *(?:이?라고 *|[을를] *)?{APPEND_VERB}",
        text.strip(),
    )
    create = regex.fullmatch(
        rf"{prefix} *(?:파일을? *)?(?:에 +)?{LITERAL_VALUE} *(?:이?라고|내용으로|로|으로) *"
        r"(?:파일 *)?(?:생성해|만들어) *(?:봐|줘|주세요)?[.!]?",
        text.strip(),
    )
    match = append or create
    if not match:
        return None
    content = next(value for value in match.groupdict().values() if value is not None)
    return ("append_file" if append else "create_file", filename, content)


def follow_up_append(text):
    """Recognize a request to append a literal to the document already in focus."""
    prefix = r"(?:(?:그러고|그리고|그다음에|그 다음에) +)?(?:(?:그|이) *(?:파일|문서) *)?(?:맨 끝에|마지막에|끝에) +"
    match = regex.fullmatch(
        rf"{prefix}{LITERAL_VALUE} *(?:이?라고 *|[을를] *)?(?:(?:그 |이 )?(?:파일|문서)에 +)?{APPEND_VERB}",
        text.strip(),
    )
    if match:
        return next(value for value in match.groupdict().values() if value is not None)
    # A trailing “문서에” or “파일에” delimits a short unquoted phrase.
    match = regex.fullmatch(
        rf"{prefix}([\p{{L}}\p{{N}}_-]+(?: +[\p{{L}}\p{{N}}_-]+){{1,7}}?) +(?:문서|파일)에 +{APPEND_VERB}",
        text.strip(),
    )
    return match.group(1) if match else None


def previous_file(user_text, answer):
    """Use the previous application response as a path hint, then read it again before writing."""
    if explicit_read(user_text):
        requested = named_file(user_text)
        header = answer.split("\n\n", 2)
        if len(header) > 1 and requested:
            resolved = regex.fullmatch(
                f"요청한 `{regex.escape(requested)}` 대신 실제 검색된 `([^`\\r\\n]+)`를 읽었습니다\\.", header[0]
            )
            if resolved:
                requested = resolved.group(1)
                header = header[1:]
        match = regex.match(r"`([^`\r\n]+)`" + regex.escape(READ_CONFIRMATION), header[0])
        if (
            match
            and requested
            and requested != match.group(1)
            and not (requested.startswith("/") and requested.endswith("/" + match.group(1)))
        ):
            return None
    elif literal_write(user_text) or follow_up_append(user_text):
        match = regex.fullmatch(r"`([^`\r\n]+)`" + regex.escape(APPEND_CONFIRMATION), answer)
    else:
        return None
    return match.group(1) if match else None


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
        tool_activity(name, args)
        result = scope.execute(name, args)
        tool_activity(name, args, result)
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
    return response(f"{note}`{selected}`{READ_CONFIRMATION}{partial}\n\n{fence}text\n{content}\n{fence}", [selected])
