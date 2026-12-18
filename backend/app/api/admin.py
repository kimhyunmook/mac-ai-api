import json
from ipaddress import ip_address
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from app.core.security import require_auth
from app.repositories.admin import explore_tables

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_auth)])


@router.get("/database")
async def database(
    request: Request,
    response: Response,
    table: Annotated[str | None, Query(max_length=130)] = None,
    page: Annotated[int, Query(ge=1, le=85_000_000)] = 1,
    record: Annotated[str | None, Query(max_length=8192)] = None,
):
    try:
        local = request.client is not None and ip_address(request.client.host).is_loopback
    except ValueError:
        local = False
    if not local:
        raise HTTPException(403, "The database dashboard is available on loopback only")
    response.headers["Cache-Control"] = "no-store"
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
