"""Authenticated access to named NestJS data operations. No database credentials."""

from contextlib import asynccontextmanager
from ipaddress import ip_address

import httpx
from fastapi import HTTPException


class Conflict(Exception):
    pass


class Operations:
    def __init__(self, client):
        self.client = client
        self.token = None

    async def call(self, operation, *args):
        response = await self.client.post(operation, json={"args": args, "transaction": self.token})
        if response.status_code == 409:
            raise Conflict()
        if response.status_code != 200:
            raise HTTPException(503, "Data service unavailable")
        return response.json()["value"]

    fetch = fetchrow = fetchval = execute = executemany = call

    @asynccontextmanager
    async def acquire(self):
        yield Operations(self.client)

    @asynccontextmanager
    async def transaction(self):
        self.token = await self.call("begin")
        try:
            yield
        except BaseException:
            await self.call("rollback")
            raise
        else:
            await self.call("commit")
        finally:
            self.token = None


class Database:
    pool = None

    async def connect(self, url, token):
        endpoint = httpx.URL(url)
        if not token or endpoint.scheme != "http" or not ip_address(endpoint.host).is_loopback:
            raise ValueError("Local data service required")
        self.pool = Operations(
            httpx.AsyncClient(
                base_url=url + "/internal/data/",
                trust_env=False,
                timeout=15,
                headers={"Authorization": "Bearer " + token},
            )
        )

    async def close(self):
        if self.pool:
            await self.pool.client.aclose()

    def require(self):
        if not self.pool:
            raise HTTPException(503, "Data service is not configured")
        return self.pool
