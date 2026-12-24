import anyio
import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.core.security import authorize

router = APIRouter()


class OwnedStream(StreamingResponse):
    def __init__(self, *args, cleanup, **kwargs):
        super().__init__(*args, **kwargs)
        self.cleanup = cleanup

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                await self.cleanup()


def error_body(path, status, message):
    if not path.startswith("/v1/"):
        return {"error": message}
    kind = {401: "authentication_error", 404: "not_found_error", 429: "rate_limit_error", 413: "request_too_large"}.get(
        status,
        "api_error"
        if status >= 500 and path == "/v1/messages"
        else "server_error"
        if status >= 500
        else "invalid_request_error",
    )
    error = {"type": kind, "message": message}
    return {"type": "error", "error": error} if path == "/v1/messages" else {"error": error}


@router.get("/v1/models")
async def models(request: Request):
    authorize(request)
    return {
        "object": "list",
        "data": [{"id": request.app.state.models.active, "object": "model", "created": 0, "owned_by": "local"}],
    }


@router.post("/api/chat")
@router.post("/v1/chat/completions")
@router.post("/v1/responses")
@router.post("/v1/messages")
async def generate(request: Request):
    state = request.app.state
    path = request.url.path
    authorize(request, path == "/v1/messages")
    payload = await request.json()
    if not isinstance(payload, dict):
        raise HTTPException(400, "Invalid JSON request")
    if path == "/v1/messages" and not request.headers.get("anthropic-version", "").strip():
        raise HTTPException(400, "anthropic-version is required")
    if path == "/v1/responses" and (
        payload.get("previous_response_id") is not None
        or payload.get("conversation") is not None
        or payload.get("store") is True
    ):
        raise HTTPException(400, "Only stateless Responses requests are supported")
    if not isinstance(payload.get("model"), str):
        raise HTTPException(400, "model is required")
    if payload["model"] != state.models.active:
        raise HTTPException(404, "Model is not available")
    gate = state.gate.acquire()
    upstream = None

    async def close():
        try:
            if upstream:
                await upstream.aclose()
        finally:
            gate.release()

    try:
        headers = {"anthropic-version": request.headers["anthropic-version"]} if path == "/v1/messages" else {}
        outbound = state.ollama.client.build_request("POST", path, json=payload, headers=headers)
        upstream = await state.ollama.client.send(outbound, stream=True)
        if upstream.status_code >= 500 or 300 <= upstream.status_code < 400:
            raise HTTPException(502, "Ollama request failed")

        async def chunks():
            try:
                async for chunk in upstream.aiter_raw():
                    yield chunk
            finally:
                await close()

        return OwnedStream(
            chunks(),
            status_code=upstream.status_code,
            headers={
                "Content-Type": upstream.headers.get("content-type", "application/json"),
                **(
                    {"Content-Encoding": upstream.headers["content-encoding"]}
                    if "content-encoding" in upstream.headers
                    else {}
                ),
            },
            cleanup=close,
        )
    except httpx.TimeoutException as error:
        await close()
        raise HTTPException(504, "Ollama request timed out") from error
    except BaseException as error:
        await close()
        if isinstance(error, httpx.HTTPError):
            raise HTTPException(502, "Ollama request failed") from error
        raise


@router.post("/chat")
async def legacy(request: Request):
    authorize(request)
    payload = await request.json()
    prompt = payload.get("prompt") if isinstance(payload, dict) else None
    if not isinstance(prompt, str) or not prompt.strip():
        raise HTTPException(400, "Prompt is required")
    from app.providers.ollama import thinking

    state = request.app.state
    async with state.gate.hold():
        return await state.ollama.json(
            "/api/chat",
            {
                "model": state.models.active,
                "messages": [{"role": "user", "content": prompt}],
                "stream": False,
                "think": thinking(state.models.active),
            },
        )
