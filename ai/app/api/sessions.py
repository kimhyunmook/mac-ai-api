import asyncio
from pathlib import PurePosixPath

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.progress import progress_stream
from app.core.security import require_auth
from app.runtime import activity

router = APIRouter(dependencies=[Depends(require_auth)])


def directory(value):
    if value is None:
        return None
    if (
        not isinstance(value, str)
        or not value
        or len(value.encode()) > 4096
        or "\0" in value
        or not value.startswith("/")
        or ".." in value.split("/")
    ):
        raise HTTPException(400, "Provide an absolute project directory or null")
    return str(PurePosixPath(value)).replace("//", "/")


@router.post("/internal/cancel/{session}/{turn}")
async def cancel(session: int, turn: int, request: Request):
    work = request.app.state.active_turns.get((session, turn))
    if work and not work.done():
        if not work.cancelling():
            work.cancel()
        await asyncio.shield(asyncio.gather(work, return_exceptions=True))
    return {"ok": True}


@router.post("/internal/index")
async def index(request: Request):
    request.app.state.chat_index.pending.set()
    return {"ok": True}


@router.post("/api/sessions/{session}/compose")
async def compose_context(session: int, request: Request):
    from app.services.context import compose

    data = await request.json()
    if not isinstance(data, dict) or not isinstance(data.get("prompt"), str) or not data["prompt"].strip():
        raise HTTPException(400, "A nonempty prompt is required")
    state = request.app.state
    if data.get("model") != state.models.active:
        raise HTTPException(409, "The active model changed; retry the request")
    model = state.models.active
    folder = directory(data.get("dir"))

    async def prepare():
        activity.report("history")
        history = await state.db.require().fetchrow("sessions.history", session)
        if not history:
            raise HTTPException(404, "Session not found")
        return await compose(state, history, data["prompt"], folder, model)

    if request.headers.get("accept") == "application/x-ndjson":
        return progress_stream(prepare, context=True)
    return await prepare()


@router.get("/internal/state")
async def runtime_state(request: Request):
    state = request.app.state
    index = state.chat_index
    return {
        "active": state.models.active,
        "model": index.active,
        "key": index.key,
        "enabled": index.enabled,
        "error": index.error,
        "sessions": [str(k[0]) for k in state.active_turns],
    }
