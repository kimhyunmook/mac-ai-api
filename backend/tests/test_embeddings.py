from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.embeddings import ChatIndex
from app.services.models import Models

TAG = "qwen3-embedding:4b"
OTHER = "qwen3-embedding:0.6b"


@pytest.fixture
def state():
    pool = AsyncMock()
    ollama = SimpleNamespace(installed=AsyncMock(return_value=[TAG, OTHER]), json=AsyncMock())
    state = SimpleNamespace(
        ollama=ollama, db=SimpleNamespace(pool=pool, require=lambda: pool), gate=SimpleNamespace(busy=False)
    )
    state.chat_index = ChatIndex(state)
    return state


async def test_activation_probes_before_persisting_and_does_not_switch_chat(state):
    models = Models(SimpleNamespace(ollama_model="chat", ai_model_ram_gb=16))
    tags = {"models": [{"name": TAG, "digest": "one"}, {"name": OTHER, "digest": "two"}]}
    state.ollama.json.side_effect = [
        tags,
        {"embeddings": [[1, 0]]},
        tags,
        {"embeddings": [[0, 0]]},
        tags,
        {"embeddings": [[0, 1]]},
    ]
    models.job = {"kind": "embedding"}
    await models.provision(state, TAG, "activate")
    index = state.chat_index
    key = index.key
    assert models.job["phase"] == "ready" and index.active == TAG and index.enabled
    await models.provision(state, OTHER, "activate")
    assert models.job["phase"] == "failed" and index.key == key
    state.db.pool.execute.assert_awaited_once()
    await models.provision(state, OTHER, "activate")
    assert index.key != key and index.active == OTHER and models.active == "chat"
    await models.provision(state, OTHER, "disable")
    assert not index.enabled and models.active == "chat"


async def test_chunk_boundaries_and_disabled_recall(state):
    index = state.chat_index
    index.enabled, index.key, index.active = True, "key", TAG
    state.db.pool.fetchrow.return_value = {"turn_id": 10, "role": "assistant", "content": "한글" * 2000}
    state.ollama.json.side_effect = lambda path, data: {"embeddings": [[1, 0] for _ in data["input"]]}
    await index.index_next(TAG, "key")
    rows = [row for call in state.db.pool.executemany.await_args_list for row in call.args[1]]
    assert rows[0][3] == 0 and rows[-1][4] == 4000 and sum(row[5] for row in rows) == 1
    assert all(a[4] - b[3] == 120 for a, b in zip(rows, rows[1:], strict=False))
    index.enabled = False
    assert not await index.recall(1, "query", [], 1000)
    state.db.pool.fetchval.assert_not_awaited()


async def test_missing_vectors_and_provider_errors_fall_back(state):
    index = state.chat_index
    index.enabled, index.key, index.active = True, "key", TAG
    state.db.pool.fetchval.side_effect = [False, True]
    assert not await index.recall(1, "query", [3], 1000)
    state.ollama.json.assert_not_awaited()
    state.ollama.json.side_effect = TimeoutError()
    assert not await index.recall(1, "query", [3], 1000)
    state.db.pool.fetch.assert_not_awaited()
