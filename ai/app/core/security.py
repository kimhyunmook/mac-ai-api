import secrets
from contextlib import asynccontextmanager

from fastapi import HTTPException, Request


def authorize(request: Request, anthropic: bool = False) -> None:
    supplied = request.headers.get("authorization", "")
    token = supplied[7:] if supplied.startswith("Bearer ") else ""
    if not supplied and anthropic:
        token = request.headers.get("x-api-key", "")
    if not secrets.compare_digest(token.encode(), request.app.state.settings.ai_api_key.encode()):
        raise HTTPException(401, "Invalid API key")


class GenerationGate:
    busy = False

    def acquire(self):
        if self.busy:
            raise HTTPException(429, "Another generation is in progress", headers={"Retry-After": "1"})
        self.busy = True
        return Lease(self)

    def release(self):
        self.busy = False

    @asynccontextmanager
    async def hold(self):
        lease = self.acquire()
        try:
            yield
        finally:
            lease.release()


class Lease:
    def __init__(self, gate):
        self.gate = gate
        self.released = False

    def release(self):
        if not self.released:
            self.released = True
            self.gate.release()


def require_auth(request: Request):
    authorize(request)
