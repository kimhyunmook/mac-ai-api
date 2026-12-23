import asyncio
import json
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import admin, agent, compat, huggingface, mcp, sessions
from app.api.turns import run_recorded
from app.core.config import Settings
from app.core.security import GenerationGate, authorize
from app.datasets.hub import Hub
from app.datasets.import_jobs import Imports
from app.datasets.service import router as dataset_router
from app.providers.mcp import Mcp
from app.providers.ollama import Ollama, OllamaInference
from app.repositories.database import Database
from app.repositories.skills import Skills
from app.runtime.agent import AgentRuntime
from app.services.embeddings import ChatIndex
from app.services.models import Models
from app.services.models import router as model_router
from app.services.workspace import Workspace
from app.training.service import Training
from app.training.service import router as training_router


class RequestBoundary:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        origin = headers.get(b"origin", b"").decode("latin1")
        if origin and origin not in {
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://127.0.0.1:43127",
            "tauri://localhost",
            "http://tauri.localhost",
        }:
            return await JSONResponse({"error": "Origin is not allowed"}, 403)(scope, receive, send)
        maximum = 4 * 1024 * 1024 if scope["path"].startswith(("/api/sessions", "/api/datasets")) else 1024 * 1024
        if scope["path"] == "/chat":
            maximum = 16 * 1024
        data = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            data.extend(message.get("body", b""))
            if len(data) > maximum:
                return await JSONResponse(compat.error_body(scope["path"], 413, "Request body exceeds limit"), 413)(
                    scope, receive, send
                )
            if not message.get("more_body", False):
                break
        consumed = False

        async def bounded_receive():
            nonlocal consumed
            if not consumed:
                consumed = True
                return {"type": "http.request", "body": bytes(data), "more_body": False}
            return await receive()

        if scope["path"] in ("/api/chat", "/api/agent/chat") and b"x-studio-turn" in headers:
            parts = headers[b"x-studio-turn"].split(b":")
            if len(parts) != 2 or any(not p.isdigit() or len(p) > 19 or not 0 < int(p) < 2**63 for p in parts):
                return await JSONResponse({"error": "Invalid turn identifier"}, 400)(scope, receive, send)
            return await run_recorded(self.app, scope, bounded_receive, send, tuple(map(int, parts)))
        return await self.app(scope, bounded_receive, send)


def create_app(settings=None, transport=None):
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app):
        state = app.state
        state.settings = settings
        state.active_turns = {}
        state.gate = GenerationGate()
        state.db = Database()
        state.ollama = Ollama(settings, transport)
        state.inference = OllamaInference(state.ollama)
        state.skills = Skills(state.db)
        state.mcp = Mcp(settings, state.db)
        state.agent = AgentRuntime(settings, state.inference, state.skills, mcp=state.mcp)
        state.models = Models(settings)
        state.chat_index = ChatIndex(state)
        state.workspace = Workspace(settings.desktop_workspace_token)
        state.training = Training(state)
        state.hub = Hub(settings)
        state.hf_imports = Imports(state)
        parent_watch = None
        if settings.desktop_parent_pid:
            import os
            import signal

            async def watch_parent():
                while True:
                    await asyncio.sleep(1)
                    if os.getppid() != settings.desktop_parent_pid:
                        os.kill(os.getpid(), signal.SIGTERM)
                        return

            parent_watch = asyncio.create_task(watch_parent())
        try:
            if settings.database_url:
                await state.db.connect(settings.database_url)
                await state.mcp.configure()
                state.mcp.start_monitor()
            await state.models.load(state.db)
            await state.chat_index.start()
            await state.training.recover()
            await state.hf_imports.recover()
            yield
        finally:
            if parent_watch:
                parent_watch.cancel()
                await asyncio.gather(parent_watch, return_exceptions=True)
            await state.hf_imports.close()
            await state.hub.close()
            await state.training.close()
            if state.models.background:
                state.models.background.cancel()
                await asyncio.gather(state.models.background, return_exceptions=True)
            await state.chat_index.close()
            await state.mcp.close()
            state.workspace.close()
            await state.ollama.close()
            await state.db.close()

    app = FastAPI(title="Mac AI Python API", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.add_middleware(RequestBoundary)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request, error):
        return JSONResponse(
            compat.error_body(request.url.path, error.status_code, str(error.detail)),
            error.status_code,
            headers=error.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def invalid(request, error):
        return JSONResponse(compat.error_body(request.url.path, 422, "Invalid request fields"), 422)

    @app.exception_handler(json.JSONDecodeError)
    async def invalid_json(request, error):
        return JSONResponse(compat.error_body(request.url.path, 400, "Invalid JSON request"), 400)

    @app.exception_handler(Exception)
    async def unexpected(request, error):
        logging.getLogger("mac_ai").error("Request failed: %s", type(error).__name__)
        return JSONResponse(compat.error_body(request.url.path, 500, "Internal server error"), 500)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/ready")
    async def ready(request: Request):
        authorize(request)
        try:
            if settings.database_url:
                await asyncio.wait_for(app.state.db.require().fetchval("SELECT 1"), 1)
            response = await app.state.ollama.client.get("/api/version", timeout=1)
            response.raise_for_status()
        except (TimeoutError, httpx.HTTPError):
            raise HTTPException(503, "Backend dependencies are not ready") from None
        return {"status": "ready", "backend": "python", "database": app.state.db.pool is not None}

    for router in (
        compat.router,
        sessions.router,
        agent.router,
        admin.router,
        mcp.router,
        model_router,
        dataset_router,
        huggingface.router,
        training_router,
    ):
        app.include_router(router)
    return app


def run():
    import sys

    if len(sys.argv) > 2 and sys.argv[1] == "--training-worker":
        from app.training.worker import main

        raise SystemExit(main(sys.argv[2]))
    import uvicorn

    settings = Settings()
    import os
    from contextlib import ExitStack
    from pathlib import Path

    with ExitStack() as cleanup:
        if not getattr(sys, "frozen", False):
            folder = Path(__file__).resolve().parents[1] / ".run"
            folder.mkdir(mode=0o700, exist_ok=True)
            marker = folder / f"api-{os.getpid()}.json"
            fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            cleanup.callback(marker.unlink, missing_ok=True)
            cleanup.callback(os.close, fd)
            os.write(fd, json.dumps({"pid": os.getpid(), "backend": "python"}).encode())
        uvicorn.run(
            create_app(settings),
            host="127.0.0.1",
            port=settings.ai_api_port,
            access_log=False,
            log_level="info",
            timeout_graceful_shutdown=12,
        )


if __name__ == "__main__":
    run()
