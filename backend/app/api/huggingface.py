import json
from ipaddress import ip_address
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.core.security import require_auth
from app.datasets.import_jobs import ImportRequest, public


def local(request: Request):
    try:
        if request.client and ip_address(request.client.host).is_loopback:
            return
    except ValueError:
        pass
    raise HTTPException(403, "Hugging Face 가져오기는 로컬 앱에서만 사용할 수 있습니다.")


router = APIRouter(prefix="/api/huggingface", dependencies=[Depends(require_auth), Depends(local)])


@router.get("/status")
async def status(request: Request):
    return {
        "token_configured": bool(request.app.state.hub.token),
        "download_max_bytes": request.app.state.settings.hf_download_max_bytes,
        "stream_json_arrays": True,
    }


@router.get("/search")
async def search(
    request: Request,
    q: Annotated[str, Query(max_length=100)] = "",
    sort: Literal["popular", "downloads", "latest"] = "popular",
    offset: Annotated[int, Query(ge=0, le=10000)] = 0,
    limit: Annotated[int, Query(ge=1, le=50)] = 24,
):
    rows = await request.app.state.hub.search(q.strip(), sort, offset, limit + 1)
    more = len(rows) > limit
    capped = more and offset + limit > 10000
    return {"datasets": rows[:limit], "has_more": more and not capped, "capped": capped}


@router.get("/dataset")
async def dataset(request: Request, repo: Annotated[str, Query(max_length=200)]):
    return await request.app.state.hub.detail(repo)


@router.get("/splits")
async def splits(request: Request, repo: Annotated[str, Query(max_length=200)]):
    payload = await request.app.state.hub.viewer("splits", {"dataset": repo})
    result = [
        {"config": item["config"], "split": item["split"]}
        for item in payload.get("splits", [])[:150]
        if isinstance(item, dict) and isinstance(item.get("config"), str) and isinstance(item.get("split"), str)
    ]
    return {"splits": result, "pending": bool(payload.get("pending")), "failed": bool(payload.get("failed"))}


@router.get("/preview")
async def preview(
    request: Request,
    repo: Annotated[str, Query(max_length=200)],
    config: Annotated[str, Query(min_length=1, max_length=150)],
    split: Annotated[str, Query(min_length=1, max_length=150)],
    offset: Annotated[int, Query(ge=0, le=250_000)] = 0,
):
    payload = await request.app.state.hub.viewer(
        "rows",
        {
            "dataset": repo,
            "config": config,
            "split": split,
            "offset": offset,
            "length": 8,
        },
    )
    rows = []
    for row in payload.get("rows", [])[:8]:
        value = row.get("row")
        text = json.dumps(value, ensure_ascii=False)
        rows.append({"index": row.get("row_idx"), "text": text[:5000], "truncated": len(text) > 5000})
    next_offset = offset + len(rows)
    total = payload.get("num_rows_total")
    return {
        "rows": rows,
        "total": total,
        "next_offset": next_offset
        if rows and next_offset <= 250_000 and isinstance(total, int) and next_offset < total
        else None,
    }


@router.get("/jobs")
async def jobs(
    request: Request,
    offset: Annotated[int, Query(ge=0, le=2147483647)] = 0,
    limit: Annotated[int, Query(ge=1, le=50)] = 50,
):
    rows = await request.app.state.db.require().fetch(
        "SELECT * FROM mac_ai.hf_import_jobs ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2",
        limit + 1,
        offset,
    )
    return {"jobs": [public(row) for row in rows[:limit]], "has_more": len(rows) > limit}


@router.post("/jobs", status_code=202)
async def start(request: Request, config: ImportRequest):
    return await request.app.state.hf_imports.start(config)


@router.post("/jobs/{identifier}/cancel")
async def cancel(request: Request, identifier: str):
    return await request.app.state.hf_imports.cancel(identifier)


@router.post("/jobs/{identifier}/retry", status_code=202)
async def retry(request: Request, identifier: str):
    return await request.app.state.hf_imports.retry(identifier)
