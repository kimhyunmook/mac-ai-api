from app.runtime import activity
from app.runtime.run_state import execution
from app.services.agent_task import Task, evidence
from app.services.blocking import run_blocking
from app.services.file_requests import (
    APPEND_CONFIRMATION,
    explicit_read,
    follow_up_append,
    literal_directory,
    literal_write,
    named_file,
    previous_file,
    read_named,
)


async def direct_file_request(body, run, executor):
    scope = executor.scope
    prompt = body.messages[-1].content
    recent_path = None
    if len(body.messages) >= 3 and [m.role for m in body.messages[-3:-1]] == [
        "user",
        "assistant",
    ]:
        recent_path = previous_file(body.messages[-3].content, body.messages[-2].content)

    directory = literal_directory(prompt)
    write = ("create_directory", directory, None) if directory else literal_write(prompt)
    if write is None and recent_path:
        content = follow_up_append(prompt)
        if content is not None:
            write = ("append_file", recent_path, content)
    if write:
        tool, path, content = write
        run.task = Task(kind="modify_files", objective=f"{tool}: {path}"[:300])
        action = {"create_directory": "폴더를 만들겠습니다", "create_file": "파일을 만들겠습니다",
                  "append_file": "파일 끝에 내용을 추가하겠습니다"}[tool]
        activity.report("plan", kind=run.task.kind, objective=f"{path[:250]} {action}.")
        if scope is None:
            return run.result(
                "이 파일 작업은 Tauri 앱에서 프로젝트 폴더를 선택한 뒤 실행할 수 있습니다.",
                interrupted=True,
            )
        if scope.fd is None:
            return run.request_workspace()
        args = {"path": path}
        if content is not None:
            args["content"] = content
        if tool == "append_file":
            existing = await executor.workspace_call("read_file", {"path": path}, "application")
            if "error" in existing:
                return run.result(
                    f"`{path}` 파일을 읽지 못해 추가를 중단했습니다. {existing['message']}",
                    interrupted=True,
                )
            tail = existing
            if existing["next_start_line"]:
                tail = await executor.workspace_call(
                    "read_file",
                    {
                        "path": path,
                        "start_line": existing["total_lines"],
                        "max_lines": 1,
                    },
                    "application",
                )
                if tail.get("revision") != existing["revision"]:
                    return run.result(
                        "파일 끝을 확인하는 중 내용이 바뀌었거나 파일을 읽지 못했습니다.",
                        interrupted=True,
                    )
            last = tail["content"]
            newline = "\r\n" if "\r\n" in last or "\r\n" in existing["content"] else "\n"
            prefix = newline if last and not last.endswith(("\n", "\r")) else ""
            args.update(
                content=prefix + content + newline,
                expected_revision=existing["revision"],
            )
        outcome = await executor.workspace_call(tool, args, "application")
        if tool == "create_directory":
            if outcome.get("verified") is True:
                return run.result(f"`{outcome['path']}` 폴더를 생성했습니다.")
            reason = {
                "ALREADY_EXISTS": "같은 이름의 파일이나 폴더가 이미 있습니다.",
                "PATH_NOT_FOUND": "상위 폴더가 없습니다.",
                "NOT_A_DIRECTORY": "상위 경로가 폴더가 아닙니다.",
                "ACCESS_DENIED": "선택한 프로젝트 안에 접근 가능한 상대 경로를 지정해 주세요.",
                "WORKSPACE_CHANGED": "작업 중 선택한 프로젝트가 변경됐습니다.",
            }.get(outcome.get("code"), "API 기록에서 도구 오류를 확인해 주세요.")
            return run.result(f"`{path}` 폴더 생성을 확인하지 못했습니다. {reason}", interrupted=True)
        if outcome.get("verified") is not True:
            return run.result(
                f"`{path}` 작업에 실패했습니다. API 기록에서 도구 오류를 확인해 주세요.",
                interrupted=True,
            )
        action = " 생성했습니다." if tool == "create_file" else APPEND_CONFIRMATION
        return run.result(f"`{outcome['path']}`{action}")
    target = named_file(prompt)
    if explicit_read(prompt):
        if target is None and any(word in prompt.lower() for word in ("다시", "그 파일", "그파일", "again")):
            target = recent_path or next(
                (named_file(m.content) for m in reversed(body.messages) if m.role == "user" and named_file(m.content)),
                None,
            )
        if target:
            activity.report("plan", kind="inspect_files", objective=f"{target[:280]} 파일을 읽겠습니다.")
            if scope and scope.fd is None:
                return run.request_workspace()
            output = await run_blocking(read_named, scope, target, run.model)
            output["execution"] = execution(run.id, output["tool_events"])
            output["discovery"] = {
                "kind": "inspect_files",
                "objective": f"{target} 파일 읽기",
                "status": "completed" if output["references_read"] else "failed",
                "files": output["references_read"],
                "evidence": evidence(output["tool_events"]),
            }
            return output
    return None
