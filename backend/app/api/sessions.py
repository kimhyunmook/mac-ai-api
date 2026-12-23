import asyncio
from pathlib import PurePosixPath

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.progress import progress_stream
from app.api.turns import STOPPED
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


def db(request):
    return request.app.state.db.require()


def public(record):
    value = dict(record)
    if "id" in value:
        value["id"] = str(value["id"])
    if value.get("summary_through_turn_id") is not None:
        value["summary_through_turn_id"] = str(value["summary_through_turn_id"])
    return value


@router.get("/api/sessions")
async def listing(request: Request, dir: str | None = None):
    rows = await db(request).fetch(
        "SELECT id,title,dir,updated_at FROM mac_ai.chat_sessions WHERE ($1::text IS NULL OR dir=$1) ORDER BY updated_at DESC,id DESC LIMIT 100",
        directory(dir),
    )
    return {"sessions": [public(row) for row in rows]}


@router.post("/api/sessions")
async def create(request: Request):
    body = await request.body()
    data = await request.json() if body else {}
    if not isinstance(data, dict):
        raise HTTPException(400, "Invalid session")
    return public(
        await db(request).fetchrow(
            "INSERT INTO mac_ai.chat_sessions(dir) VALUES($1) RETURNING id,title,dir,updated_at",
            directory(data.get("dir")),
        )
    )


@router.get("/api/sessions/{session}")
async def detail(session: int, request: Request):
    async with db(request).acquire() as connection:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            row = await connection.fetchrow("SELECT * FROM mac_ai.chat_sessions WHERE id=$1", session)
            if not row:
                raise HTTPException(404, "Session not found")
            result = public(row)
            result["turns"] = []
            turns = {}
            for turn in await connection.fetch(
                "SELECT * FROM mac_ai.chat_turns WHERE session_id=$1 ORDER BY id", session
            ):
                item = public(turn)
                item.pop("session_id", None)
                item["dir"] = row["dir"]
                item["messages"] = []
                turns[turn["id"]] = item
                result["turns"].append(item)
            for message in await connection.fetch(
                """SELECT m.turn_id,m.role,m.content,m.references_read AS "references"
                FROM mac_ai.chat_messages m JOIN mac_ai.chat_turns t ON t.id=m.turn_id
                WHERE t.session_id=$1 ORDER BY m.turn_id,m.role DESC""",
                session,
            ):
                value = dict(message, dir=row["dir"])
                turns[value.pop("turn_id")]["messages"].append(value)
            return result


@router.delete("/api/sessions/{session}")
async def delete_session(session: int, request: Request):
    async with db(request).acquire() as connection:
        async with connection.transaction():
            exists = await connection.fetchval("SELECT id FROM mac_ai.chat_sessions WHERE id=$1 FOR UPDATE", session)
            if exists is None:
                raise HTTPException(404, "Session not found")
            pending = await connection.fetchval(
                "SELECT EXISTS(SELECT 1 FROM mac_ai.chat_turns WHERE session_id=$1 AND status='pending')", session
            )
            if pending:
                raise HTTPException(409, "This session has an active response and cannot be deleted yet")
            await connection.execute("DELETE FROM mac_ai.chat_sessions WHERE id=$1", session)
    return {"id": str(session), "deleted": True}


@router.get("/api/sessions/{session}/context")
async def context(session: int, request: Request):
    result = await detail(session, request)
    return {
        key: result[key] for key in ("dir", "context_summary", "summary_through_turn_id", "session_memory_summary")
    } | {
        "turns": [
            {"id": t["id"], "status": t["status"], "messages": t["messages"]}
            for t in result["turns"]
            if t["status"] == "completed"
        ]
    }


@router.post("/api/sessions/{session}/summary")
async def summary(session: int, request: Request):
    data = await request.json()
    try:
        turn = int(data["through_turn_id"])
        content = data["summary"]
        assert turn > 0 and isinstance(content, str) and content.strip() and len(content.encode()) <= 32000
    except (KeyError, TypeError, ValueError, AssertionError) as error:
        raise HTTPException(400, "Invalid conversation summary") from error
    result = await db(request).execute(
        """UPDATE mac_ai.chat_sessions SET context_summary=$2,summary_through_turn_id=$3,
        context_updated_at=now(),updated_at=GREATEST(updated_at,now()) WHERE id=$1 AND EXISTS
        (SELECT 1 FROM mac_ai.chat_turns WHERE session_id=$1 AND id=$3 AND status='completed')
        AND (summary_through_turn_id IS NULL OR summary_through_turn_id<$3)""",
        session,
        content.strip(),
        turn,
    )
    if result == "UPDATE 0":
        raise HTTPException(409, "Summary checkpoint is stale or session is missing")
    return {"summary_through_turn_id": str(turn)}


@router.post("/api/sessions/{session}/turns")
async def begin(session: int, request: Request):
    data = await request.json()
    try:
        body = data["request_body"]
        prompt = body["messages"][-1]
        assert prompt["role"] == "user" and isinstance(prompt["content"], str) and prompt["content"].strip()
        assert data["endpoint"] in ("/api/chat", "/api/agent/chat")
    except (KeyError, TypeError, IndexError, AssertionError) as error:
        raise HTTPException(400, "Last message must be a user message and endpoint valid") from error
    async with db(request).acquire() as connection:
        async with connection.transaction():
            selected = await connection.fetchrow("SELECT dir FROM mac_ai.chat_sessions WHERE id=$1 FOR UPDATE", session)
            if not selected:
                raise HTTPException(404, "Session not found")
            if selected["dir"] != directory(data.get("dir")):
                raise HTTPException(409, "Session belongs to another project directory")
            title = " ".join(prompt["content"].split())[:48]
            await connection.execute(
                """UPDATE mac_ai.chat_sessions SET updated_at=now(),title=CASE WHEN NOT EXISTS
                (SELECT 1 FROM mac_ai.chat_turns WHERE session_id=$1) THEN $2 ELSE title END WHERE id=$1""",
                session,
                title,
            )
            if not any(key[0] == session for key in request.app.state.active_turns):
                await connection.execute(
                    """UPDATE mac_ai.chat_turns SET status='failed',failure='Recording timed out',finished_at=now()
                    WHERE session_id=$1 AND status='pending' AND created_at<now()-interval '10 minutes'""",
                    session,
                )
            turn = await connection.fetchval(
                """INSERT INTO mac_ai.chat_turns(session_id,endpoint,request_body) VALUES($1,$2,$3)
                ON CONFLICT (session_id) WHERE status='pending' DO NOTHING RETURNING id""",
                session,
                data["endpoint"],
                body,
            )
            if turn is None:
                raise HTTPException(409, "This session already has an active turn")
            await connection.execute(
                "INSERT INTO mac_ai.chat_messages(turn_id,role,content) VALUES($1,'user',$2)", turn, prompt["content"]
            )
    return {"id": str(turn)}


@router.post("/api/sessions/{session}/turns/{turn}/cancel")
async def cancel_turn(session: int, turn: int, request: Request):
    pool = db(request)
    result = await pool.execute(
        """UPDATE mac_ai.chat_turns SET status='cancelled',finished_at=now(),failure=$3
           WHERE session_id=$1 AND id=$2 AND status='pending'""",
        session, turn, STOPPED,
    )
    if result == "UPDATE 0":
        status = await pool.fetchval(
            "SELECT status FROM mac_ai.chat_turns WHERE session_id=$1 AND id=$2", session, turn
        )
        if status is None:
            raise HTTPException(404, "해당 대화에서 요청을 찾지 못했습니다.")
        if status != "cancelled":
            raise HTTPException(409, "이미 종료된 요청입니다.")

    work = request.app.state.active_turns.get((session, turn))
    if work and not work.done():
        if not work.cancelling():
            work.cancel()
        # The wrapped response owns the inference slot, HTTP connection and workspace.
        await asyncio.shield(asyncio.gather(work, return_exceptions=True))
    return {"id": str(turn), "status": "cancelled"}


@router.put("/api/sessions/{session}/turns/{turn}")
async def finish(session: int, turn: int, request: Request):
    data = await request.json()
    status = data.get("status")
    assistant = data.get("assistant")
    if (
        status not in ("completed", "failed", "cancelled")
        or (status == "completed" and assistant is None)
        or (assistant is not None and (not isinstance(assistant, str) or not assistant.strip()))
        or (
            data.get("http_status") is not None
            and (not isinstance(data["http_status"], int) or not 100 <= data["http_status"] <= 599)
        )
    ):
        raise HTTPException(400, "Invalid turn result")
    async with db(request).acquire() as connection:
        async with connection.transaction():
            result = await connection.execute(
                """UPDATE mac_ai.chat_turns SET status=$3,http_status=$4,content_type=$5,response_body=$6,
                failure=$7,finished_at=now() WHERE session_id=$1 AND id=$2 AND status='pending'""",
                session,
                turn,
                status,
                data.get("http_status"),
                data.get("content_type"),
                data.get("response_body"),
                data.get("failure"),
            )
            if result == "UPDATE 0":
                # A stop from another tab can precede the original stream's final activity log.
                if status == "cancelled" and data.get("response_body"):
                    await connection.execute(
                        """UPDATE mac_ai.chat_turns SET response_body=$3,content_type=$4
                           WHERE session_id=$1 AND id=$2 AND status='cancelled' AND response_body IS NULL""",
                        session, turn, data["response_body"], data.get("content_type"),
                    )
                if not await connection.fetchval(
                    "SELECT EXISTS(SELECT 1 FROM mac_ai.chat_turns WHERE session_id=$1 AND id=$2 AND status=$3)",
                    session,
                    turn,
                    status,
                ):
                    raise HTTPException(409, "Turn is missing or already finalized")
            elif status in ("completed", "failed") and assistant is not None:
                await connection.execute(
                    "INSERT INTO mac_ai.chat_messages(turn_id,role,content,references_read) VALUES($1,'assistant',$2,$3)",
                    turn,
                    assistant,
                    data.get("references", []),
                )
    if status == "completed":
        request.app.state.chat_index.pending.set()
    return {"id": str(turn)}


async def composition_history(session, request):
    """Keep unsummarized pairs plus the last four user turns for memory decisions."""
    async with db(request).acquire() as connection:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            row = await connection.fetchrow("SELECT * FROM mac_ai.chat_sessions WHERE id=$1", session)
            if not row:
                raise HTTPException(404, "Session not found")
            pairs = await connection.fetch(
                """WITH selected AS (
                    SELECT id,status FROM mac_ai.chat_turns
                    WHERE session_id=$1 AND status IN ('completed','failed') AND id > $2
                    UNION ALL
                    (SELECT id,status FROM mac_ai.chat_turns
                     WHERE session_id=$1 AND status='completed' AND id <= $2 ORDER BY id DESC LIMIT 4)
                )
                SELECT t.id,t.status,u.content AS prompt,a.content AS reply FROM selected t
                JOIN mac_ai.chat_messages u ON u.turn_id=t.id AND u.role='user'
                JOIN mac_ai.chat_messages a ON a.turn_id=t.id AND a.role='assistant'
                ORDER BY t.id""",
                session,
                row["summary_through_turn_id"] or 0,
            )
    return public(row) | {
        "turns": [
            {
                "id": str(pair["id"]),
                "status": pair["status"],
                "messages": [
                    {"role": "user", "content": pair["prompt"]},
                    {"role": "assistant", "content": pair["reply"]},
                ],
            }
            for pair in pairs
        ]
    }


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
        history = await composition_history(session, request)
        return await compose(state, history, data["prompt"], folder, model)

    if request.headers.get("accept") == "application/x-ndjson":
        return progress_stream(prepare, context=True)
    return await prepare()
