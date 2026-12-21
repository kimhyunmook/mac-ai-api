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


@router.get("")
async def listing(request: Request):
    state = request.app.state
    db = state.db.require()
    return {
        "servers": [dict(row) for row in await db.fetch("SELECT * FROM mac_ai.mcp_servers ORDER BY id")],
        "tools": [
            dict(row)
            for row in await db.fetch(
                """SELECT t.*, ARRAY(SELECT st.skill_name FROM mac_ai.skill_tools st
                WHERE st.tool_name=t.name ORDER BY st.skill_name) AS skills
                FROM mac_ai.tools t WHERE t.mcp_server_id IS NOT NULL ORDER BY t.mcp_server_id,t.mcp_name"""
            )
        ],
        "skills": (await state.skills.listing())["skills"],
        "events": [
            dict(row) for row in await db.fetch("SELECT * FROM mac_ai.mcp_tool_events ORDER BY id DESC LIMIT 24")
        ],
    }


@router.post("")
async def update(change: Change, request: Request):
    state = request.app.state
    db = state.db.require()
    if change.action in {"server", "sync"}:
        row = await db.fetchrow("SELECT * FROM mac_ai.mcp_servers WHERE id=$1", change.name)
        if row is None:
            raise HTTPException(404, "MCP server is not configured")
        if change.action == "server":
            if change.enabled is None:
                raise HTTPException(422, "Supply enabled")
            if change.enabled:
                await db.execute("UPDATE mac_ai.mcp_servers SET enabled=true WHERE id=$1", change.name)
            else:
                async with state.mcp.sync_lock:
                    await db.execute(
                        "UPDATE mac_ai.mcp_servers SET enabled=false,status='disconnected' WHERE id=$1", change.name
                    )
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
        if change.enabled is None:
            raise HTTPException(422, "Supply enabled")
        row = await db.fetchrow("SELECT * FROM mac_ai.tools WHERE name=$1 AND mcp_server_id IS NOT NULL", change.name)
        if row is None:
            raise HTTPException(404, "MCP tool is not registered")
        if change.enabled and (row["policy"] == "catalog" or not row["available"]):
            raise HTTPException(409, "Tool is unavailable or catalog-only")
        if change.action == "tool":
            await db.execute("UPDATE mac_ai.tools SET enabled=$2 WHERE name=$1", change.name, change.enabled)
        else:
            if not change.skill or not await db.fetchval(
                "SELECT EXISTS(SELECT 1 FROM mac_ai.skills WHERE name=$1 AND enabled)", change.skill
            ):
                raise HTTPException(404, "Skill is not available")
            if change.enabled:
                await db.execute(
                    "INSERT INTO mac_ai.skill_tools(skill_name,tool_name) VALUES($1,$2) ON CONFLICT DO NOTHING",
                    change.skill,
                    change.name,
                )
            else:
                await db.execute(
                    "DELETE FROM mac_ai.skill_tools WHERE skill_name=$1 AND tool_name=$2", change.skill, change.name
                )
    return {"ok": True}
