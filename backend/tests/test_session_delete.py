from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.sessions import delete_session


class Transaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


class Connection:
    def __init__(self, exists=True, pending=False):
        self.exists = exists
        self.pending = pending
        self.deleted = False

    def transaction(self):
        return Transaction()

    async def fetchval(self, query, *_):
        if "FOR UPDATE" in query:
            return 7 if self.exists else None
        return self.pending

    async def execute(self, *_):
        self.deleted = True


class Acquire:
    def __init__(self, connection):
        self.connection = connection

    async def __aenter__(self):
        return self.connection

    async def __aexit__(self, *_):
        return False


class Pool:
    def __init__(self, connection):
        self.connection = connection

    def acquire(self):
        return Acquire(self.connection)


@pytest.mark.asyncio
async def test_delete_session_cascades_only_when_no_turn_is_active():
    connection = Connection(pending=True)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db=SimpleNamespace(require=lambda: Pool(connection)))))
    with pytest.raises(HTTPException) as error:
        await delete_session(7, request)
    assert error.value.status_code == 409
    assert not connection.deleted

    connection.pending = False
    assert await delete_session(7, request) == {"id": "7", "deleted": True}
    assert connection.deleted


@pytest.mark.asyncio
async def test_delete_session_returns_404_when_missing():
    connection = Connection(exists=False)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db=SimpleNamespace(require=lambda: Pool(connection)))))
    with pytest.raises(HTTPException) as error:
        await delete_session(7, request)
    assert error.value.status_code == 404
    assert not connection.deleted
