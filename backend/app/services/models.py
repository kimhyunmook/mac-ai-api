import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.security import require_auth
from app.services.embeddings import CATALOG

router = APIRouter(dependencies=[Depends(require_auth)])


class Models:
    def __init__(self, settings):
        self.active = settings.ollama_model
        self.ram_gb = settings.ai_model_ram_gb
        self.job = None
        self.background = None

    async def load(self, db):
        if db.pool:
            self.active = (
                await db.pool.fetchval("SELECT active_tag FROM mac_ai.model_settings WHERE singleton") or self.active
            )

    async def provision(self, state, tag, action="provision"):
        try:
            embedding = self.job.get("kind") == "embedding"
            if action == "disable":
                await state.chat_index.configure(tag, False)
                self.job.update(phase="ready")
                return
            if tag not in await state.ollama.installed():
                if action == "activate":
                    self.job.update(phase="failed", error="설치된 모델을 찾지 못했습니다. 다시 다운로드하세요.")
                    return
                self.job.update(phase="downloading")
                success = False
                async with state.ollama.client.stream(
                    "POST", "/api/pull", json={"model": tag, "stream": True}, timeout=3600
                ) as response:
                    response.raise_for_status()
                    async for line in response.aiter_lines():
                        if len(line.encode()) > 65536:
                            raise ValueError("Oversized pull frame")
                        if not line.strip():
                            continue
                        frame = json.loads(line)
                        if "error" in frame:
                            raise ValueError("Model pull failed")
                        success = success or frame.get("status") == "success"
                        total = frame.get("total", 0)
                        self.job["progress"] = min(100, int(frame.get("completed", 0) * 100 / total)) if total else None
                if not success:
                    raise ValueError("Pull did not finish")
            if action == "download":
                if embedding and tag == state.chat_index.active:
                    state.chat_index.pending.set()
                self.job.update(phase="downloaded", progress=None)
                return
            self.job.update(phase="warming", progress=None)
            if embedding:
                async with asyncio.timeout(90):
                    await state.chat_index.configure(tag, True)
                self.job.update(phase="ready")
                return
            while state.gate.busy:
                await asyncio.sleep(0.1)
            async with state.gate.hold():
                result = await state.ollama.json("/api/chat", {"model": tag, "messages": [], "stream": False})
                if not result.get("done") or "error" in result:
                    raise ValueError("Warmup did not finish")
                await state.db.require().execute(
                    "INSERT INTO mac_ai.model_settings(active_tag) VALUES($1) ON CONFLICT(singleton) DO UPDATE SET active_tag=excluded.active_tag,updated_at=now()",
                    tag,
                )
                self.active = tag
            self.job.update(phase="ready")
        except asyncio.CancelledError:
            self.job.update(phase="failed", error="앱 종료로 모델 준비가 중단됐습니다.")
            raise
        except Exception:
            self.job.update(phase="failed", error="모델 설치 또는 로드에 실패했습니다. Ollama 상태를 확인해 주세요.")


@router.get("/api/model-settings/active")
async def active(request: Request):
    return {"active": request.app.state.models.active}


@router.get("/api/model-settings")
async def settings(request: Request):
    state = request.app.state
    catalog = []
    if state.db.pool:
        catalog = [
            dict(r)
            for r in await state.db.pool.fetch(
                "SELECT tag,label,category,description,download_gb::float8,recommended_ram_gb,source_url FROM mac_ai.model_catalog ORDER BY sort_order,tag"
            )
        ]
    available = True
    try:
        installed = await state.ollama.installed()
    except HTTPException:
        installed = []
        available = False
    return {
        "active": state.models.active,
        "job": state.models.job,
        "embedding": await state.chat_index.status(),
        "catalog": catalog,
        "installed": installed,
        "ollama_available": available,
        "separate_download": True,
        "ram_gb": state.models.ram_gb,
    }


@router.post("/api/model-settings", status_code=202)
async def select(request: Request):
    state = request.app.state
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(400, "Provide model settings")
    tag = body.get("tag")
    action = body.get("action", "provision")
    kind = body.get("kind", "chat")
    if kind not in ("chat", "embedding"):
        raise HTTPException(400, "Invalid model kind")
    disable = kind == "embedding" and action == "disable"
    if not disable and action not in ("provision", "download", "activate"):
        raise HTTPException(400, "Invalid model action")
    if not isinstance(tag, str):
        raise HTTPException(400, "Provide a model tag")
    pool = state.db.require()
    if kind == "embedding":
        if tag not in CATALOG or (disable and tag != state.chat_index.active):
            raise HTTPException(400, "임베딩 모델을 확인해 주세요.")
        needed = 0 if disable else CATALOG[tag][1]
    else:
        needed = await pool.fetchval("SELECT recommended_ram_gb FROM mac_ai.model_catalog WHERE tag=$1", tag)
    if needed is None:
        raise HTTPException(404, "추천 목록에 있는 모델만 선택할 수 있습니다.")
    if needed > state.models.ram_gb:
        raise HTTPException(422, "이 맥의 메모리 권장 범위를 넘는 모델입니다.")
    if state.models.background and not state.models.background.done():
        raise HTTPException(409, "다른 모델을 준비하는 중입니다.")
    state.models.job = {"kind": kind, "tag": tag, "action": action, "phase": "checking", "progress": None, "error": None}
    state.models.background = asyncio.create_task(state.models.provision(state, tag, action))
    return {"status": "accepted"}


@router.get("/api/model-runtimes")
async def runtimes(request: Request):
    state = request.app.state
    entries = [
        (
            "lm-studio",
            "LM Studio",
            "https://lmstudio.ai/docs/developer/openai-compat/models",
            state.settings.ai_lm_studio_port,
        ),
        (
            "llama-cpp",
            "llama.cpp",
            "https://github.com/ggml-org/llama.cpp/tree/master/tools/server",
            state.settings.ai_llama_cpp_port,
        ),
        (
            "mlx-lm",
            "MLX LM",
            "https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md",
            state.settings.ai_mlx_lm_port,
        ),
    ]

    async def detect(entry):
        id, name, url, port = entry
        try:
            response = await state.ollama.client.get(f"http://127.0.0.1:{port}/v1/models", timeout=0.8)
            response.raise_for_status()
            models = [m["id"] for m in response.json()["data"][:100]]
            available = True
        except Exception:
            models = []
            available = False
        return {"id": id, "name": name, "documentation": url, "port": port, "available": available, "models": models}

    recommendations = (
        [
            dict(r)
            for r in await state.db.pool.fetch(
                "SELECT runtime,model_id,label,format,source_url FROM mac_ai.runtime_model_catalog ORDER BY runtime,sort_order"
            )
        ]
        if state.db.pool
        else []
    )
    return {"runtimes": await asyncio.gather(*(detect(e) for e in entries)), "recommendations": recommendations}
