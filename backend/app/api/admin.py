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
