import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.progress import progress_stream
from app.core.security import require_auth
from app.runtime.schemas import AgentRequest
from app.services.blocking import run_blocking
from app.services.workspace import read_raw, relative

router = APIRouter(dependencies=[Depends(require_auth)])


@router.get("/api/skills")
async def skills(request: Request):
    return await request.app.state.skills.listing()


@router.post("/api/local/workspace")
async def grant(request: Request):
    workspace = request.app.state.workspace
    if not workspace.native(request.headers.get("x-desktop-workspace-token", "")):
        raise HTTPException(403, "Native workspace permission required")
    data = await request.json()
    path = data.get("path")
    if path is not None and (not isinstance(path, str) or len(path.encode()) > 4096):
        raise HTTPException(400, "Invalid project folder")
    try:
        await asyncio.to_thread(workspace.select, path)
    except (ValueError, OSError) as error:
        raise HTTPException(400, "Invalid project folder") from error
    return {"ok": True}


@router.post("/api/local/ticket")
async def ticket(request: Request):
    workspace = request.app.state.workspace
    if not workspace.native(request.headers.get("x-desktop-workspace-token", "")):
        raise HTTPException(403, "Native workspace permission required")
    try:
        return {"ticket": workspace.issue()}
    except ValueError as error:
        raise HTTPException(429, str(error)) from error


def activity_stream(state, body, scope):
    lease = state.gate.acquire()

    def cleanup():
        lease.release()
        if scope:
            scope.close()

    return progress_stream(lambda: state.agent.run(body, state.models.active, scope), cleanup=cleanup)


@router.post("/api/agent/chat")
async def chat(body: AgentRequest, request: Request):
    state = request.app.state
    if body.model is not None and body.model != state.models.active:
        raise HTTPException(404, "Model is not available")
    scope = None
    if request.headers.get("x-desktop-agent-ticket"):
        try:
            scope = state.workspace.claim(request.headers["x-desktop-agent-ticket"])
        except ValueError as error:
            raise HTTPException(403, "Desktop permission expired; select the workspace and retry") from error
    try:
        if scope and body.workspace is not None and body.workspace.get("dir") != scope.root:
            raise HTTPException(409, "Workspace directory changed; start a conversation for the selected folder")

        if request.headers.get("accept") == "application/x-ndjson":
            response = activity_stream(state, body, scope)
            scope = None  # OwnedStream closes the claimed workspace after the worker exits.
            return response

        async def process():
            async with state.gate.hold():
                model = state.models.active
                if body.model is not None and body.model != model:
                    raise HTTPException(404, "Model is not available")
                return await state.agent.run(body, model, scope)

        work = asyncio.create_task(process())

        async def disconnected():
            while not await request.is_disconnected():
                await asyncio.sleep(0.2)

        watcher = asyncio.create_task(disconnected())
        try:
            done, _ = await asyncio.wait([work, watcher], return_when=asyncio.FIRST_COMPLETED)
            if work in done:
                return await work
            work.cancel()
            await asyncio.gather(work, return_exceptions=True)
            raise HTTPException(499, "Client disconnected")
        finally:
            watcher.cancel()
            if not work.done():
                work.cancel()
            await asyncio.gather(work, watcher, return_exceptions=True)
    finally:
        if scope:
            scope.close()


@router.post("/api/local/files")
async def native_files(request: Request):
    workspace = request.app.state.workspace
    if not workspace.native(request.headers.get("x-desktop-workspace-token", "")):
        raise HTTPException(403, "Native workspace permission required")
    data = await request.json()
    if not isinstance(data, dict) or data.get("action") not in ("list_directory", "search_files", "attach_file"):
        raise HTTPException(400, "Invalid native file action")
    scope = workspace.claim(workspace.issue())
    try:
        action = data["action"]
        args = data.get("arguments", {})
        if action == "attach_file":

            def attachment():
                with workspace.lock:
                    if scope.epoch != workspace.epoch or scope.fd is None:
                        raise ValueError("Select a project folder first")
                    return read_raw(scope.fd, relative(args.get("path")), 65536)

            return {"content": await run_blocking(attachment)}
        result = await run_blocking(scope.execute, action, args)
        if "error" in result:
            raise HTTPException(400, result["error"])
        return result
    except (ValueError, OSError) as error:
        raise HTTPException(400, "File cannot be read within the selected workspace") from error
    finally:
        scope.close()
