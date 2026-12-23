"""Associate an authenticated Studio generation with its exact persisted turn."""

import asyncio
import json

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from app.core.security import require_auth

STOPPED = "응답 생성을 중지했습니다."


async def run_recorded(app, scope, receive, send, key):
    request = Request(scope)
    state = request.app.state
    try:
        require_auth(request)
    except HTTPException as error:
        return await JSONResponse({"error": error.detail}, error.status_code)(scope, receive, send)

    session, turn = key
    if key in state.active_turns:
        return await JSONResponse({"error": "이미 실행 중인 요청입니다."}, 409)(scope, receive, send)
    started = finished = False

    async def forward(message):
        nonlocal started, finished
        if message["type"] == "http.response.start":
            started = True
        elif message["type"] == "http.response.body" and not message.get("more_body"):
            finished = True
        await send(message)

    async def generate():
        # Register before checking the database so a stop between recording and dispatch wins.
        pending = await state.db.require().fetchval(
            """SELECT EXISTS(SELECT 1 FROM mac_ai.chat_turns
               WHERE session_id=$1 AND id=$2 AND endpoint=$3 AND status='pending')""",
            session, turn, scope["path"],
        )
        if not pending:
            return await JSONResponse({"error": STOPPED}, 409)(scope, receive, send)
        await app(scope, receive, forward)

    work = asyncio.create_task(generate())
    state.active_turns[key] = work
    try:
        await work
    except asyncio.CancelledError:
        if asyncio.current_task().cancelling():
            raise
        if not started:
            return await JSONResponse({"error": STOPPED}, 409)(scope, receive, send)
        if not finished:
            frame = json.dumps({"error": STOPPED, "cancelled": True})
            await send({"type": "http.response.body", "body": ("\n" + frame + "\n").encode()})
    finally:
        state.active_turns.pop(key, None)
