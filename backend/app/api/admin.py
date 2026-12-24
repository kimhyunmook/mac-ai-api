import json
from ipaddress import ip_address
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from app.core.security import require_auth
from app.repositories.admin import (
    CreateTable,
    DeleteRecord,
    DropTable,
    InsertRecord,
    RenameTable,
    UpdateRecord,
    change_table,
    explore_tables,
)


def local_only(request: Request, response: Response):
    try:
        local = request.client is not None and ip_address(request.client.host).is_loopback
    except ValueError:
        local = False
    if not local:
        raise HTTPException(403, "The database dashboard is available on loopback only")
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_auth), Depends(local_only)])


@router.post("/database/tables", status_code=201)
async def create_table(request: Request, body: CreateTable):
    return await change_table(request.app.state.db.require(), body)


@router.delete("/database/tables")
async def delete_table(request: Request, body: DropTable):
    return await change_table(request.app.state.db.require(), body)


@router.patch("/database/tables")
async def rename_table(request: Request, body: RenameTable):
    return await change_table(request.app.state.db.require(), body)


@router.post("/database/records", status_code=201)
async def insert_record(request: Request, body: InsertRecord):
    return await change_table(request.app.state.db.require(), body)


@router.patch("/database/records")
async def update_record(request: Request, body: UpdateRecord):
    return await change_table(request.app.state.db.require(), body)


@router.delete("/database/records")
async def delete_record(request: Request, body: DeleteRecord):
    return await change_table(request.app.state.db.require(), body)


@router.get("/database")
async def database(
    request: Request,
    table: Annotated[str | None, Query(max_length=130)] = None,
    page: Annotated[int, Query(ge=1, le=85_000_000)] = 1,
    record: Annotated[str | None, Query(max_length=8192)] = None,
):
    key = None
    if record is not None:
        try:
            key = json.loads(record)
        except (ValueError, RecursionError):
            raise HTTPException(422, "Invalid record key") from None
        if (
            not table
            or not isinstance(key, list)
            or not key
            or any(not isinstance(value, str) or "\0" in value for value in key)
        ):
            raise HTTPException(422, "Invalid record key")
    return await explore_tables(request.app.state.db.require(), table, page, key=key)


@router.get("/knowledge")
async def list_knowledge(request: Request, id: int | None = None):
    state = request.app.state
    pool = state.db.require()
    if id is not None:
        row = await pool.fetchrow(
            "SELECT id::text,title,content,filename,enabled,revision FROM mac_ai.knowledge_documents WHERE id=$1", id
        )
        if not row:
            raise HTTPException(404, "지식 문서를 찾을 수 없습니다.")
        return dict(row)
    index = state.chat_index
    rows = await pool.fetch(
        """
        SELECT d.id::text,d.title,d.filename,d.enabled,d.revision,d.updated_at,
               count(e.start_char) AS chunks,coalesce(bool_or(e.last_chunk),false) AS indexed
        FROM mac_ai.knowledge_documents d
        LEFT JOIN mac_ai.knowledge_embeddings e ON e.document_id=d.id AND e.revision=d.revision AND e.model_key=$1
        GROUP BY d.id ORDER BY d.updated_at DESC,d.id DESC""",
        index.key,
    )
    return {"documents": [dict(r) for r in rows], "model": index.active, "enabled": index.enabled, "error": index.error}


@router.post("/knowledge", status_code=201)
@router.put("/knowledge")
@router.delete("/knowledge")
async def write_knowledge(request: Request):
    data = await request.json()
    if not isinstance(data, dict):
        raise HTTPException(400, "문서 형식을 확인하세요.")
    state = request.app.state
    pool = state.db.require()
    if request.method != "POST":
        key = data.get("id")
        revision = data.get("revision")
        if (
            not isinstance(key, str)
            or not key.isascii()
            or not key.isdigit()
            or len(key) > 19
            or not 0 < int(key) < 2**63
            or type(revision) is not int
            or not 0 < revision < 2**63
        ):
            raise HTTPException(400, "문서 번호와 버전을 확인하세요.")
        doc_id = int(key)
    if request.method == "DELETE":
        saved = await pool.fetchval(
            "DELETE FROM mac_ai.knowledge_documents WHERE id=$1 AND revision=$2 RETURNING id", doc_id, revision
        )
    else:
        title, content, filename, enabled = (data.get(k) for k in ("title", "content", "filename", "enabled"))
        if (
            not isinstance(title, str)
            or not 0 < len(title.strip()) <= 160
            or "\0" in title
            or not isinstance(content, str)
            or not content.strip()
            or "\0" in content
            or len(content.encode()) > 262144
            or type(enabled) is not bool
            or (
                filename is not None
                and (not isinstance(filename, str) or len(filename) > 255 or "\0" in filename or "/" in filename)
            )
        ):
            raise HTTPException(422, "제목과 UTF-8 본문을 확인하세요. 최대 크기는 256 KiB입니다.")
        values = (title.strip(), content, filename, enabled)
        if request.method == "POST":
            saved = await pool.fetchval(
                "INSERT INTO mac_ai.knowledge_documents(title,content,filename,enabled) VALUES($1,$2,$3,$4) RETURNING id",
                *values,
            )
        else:
            async with pool.acquire() as db, db.transaction():
                saved = await db.fetchval(
                    """UPDATE mac_ai.knowledge_documents SET title=$1,content=$2,filename=$3,enabled=$4,
                    revision=revision+1,updated_at=now() WHERE id=$5 AND revision=$6 RETURNING id""",
                    *values,
                    doc_id,
                    revision,
                )
                if saved:
                    await db.execute("DELETE FROM mac_ai.knowledge_embeddings WHERE document_id=$1", saved)
    if not saved:
        raise HTTPException(409, "문서가 변경되었거나 삭제됐습니다. 목록을 새로고침하세요.")
    state.chat_index.pending.set()
    return {"id": str(saved)}
