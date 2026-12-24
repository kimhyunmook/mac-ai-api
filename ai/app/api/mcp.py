from ipaddress import ip_address
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core.security import require_auth
from app.providers.mcp import McpError


def local(request: Request):
    try:
        if request.client and ip_address(request.client.host).is_loopback:
            return
    except ValueError:
        pass
    raise HTTPException(403, "MCP management requires a loopback connection")


router = APIRouter(prefix="/api/mcp", dependencies=[Depends(require_auth), Depends(local)])


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["server", "sync", "tool", "skill"]
    name: str = Field(min_length=1, max_length=64)
    enabled: bool | None = None
    skill: str | None = Field(default=None, max_length=64)


@router.post("")
async def update(change: Change, request: Request):
    state = request.app.state
    db = state.db.require()
    if change.action in {"server", "sync"}:
        row = await db.fetchrow("api.mcp.update.mcp_servers", change.name)
        if row is None:
            raise HTTPException(404, "MCP server is not configured")
        if change.action == "server":
            if change.enabled is None:
                raise HTTPException(422, "Supply enabled")
            if change.enabled:
                await db.execute("api.mcp.update.mcp_servers2", change.name)
            else:
                async with state.mcp.sync_lock:
                    await db.execute("api.mcp.update.mcp_servers3", change.name)
                    connection = state.mcp.connections.pop(change.name, None)
                    if connection:
                        await connection.close()
                    state.mcp.catalog.pop(change.name, None)
                return {"ok": True}
        if change.action == "sync" and not row["enabled"]:
            raise HTTPException(409, "Enable the MCP server before synchronizing")
        try:
            await state.mcp.sync(row, force=True)
        except McpError as error:
            raise HTTPException(502, str(error)) from error
    else:
        raise HTTPException(400, "Unknown runtime action")
    return {"ok": True}
