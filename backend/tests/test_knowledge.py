import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.services.embeddings import ChatIndex


async def test_knowledge_and_session_hits_share_query_and_keep_source_types():
    pool = AsyncMock()
    pool.fetchval.return_value = True
    pool.fetch.side_effect = [
        [{"embedding_kind": "knowledge", "document_id": 9, "title": "Guide", "excerpt": "document", "score": 0.8}],
        [{"turn_id": 11, "role": "user", "excerpt": "earlier message"}],
    ]
    tag = "qwen3-embedding:4b"
    ollama = SimpleNamespace(
        json=AsyncMock(side_effect=[{"models": [{"name": tag, "digest": "version"}]}, {"embeddings": [[0, 1]]}])
    )
    index = ChatIndex(SimpleNamespace(db=SimpleNamespace(require=lambda: pool), ollama=ollama))
    index.active, index.key, index.enabled = tag, f"v1:{tag}:version", True

    hits = json.loads(await index.recall(8, "question", [14], 1024))
    assert [hit["embedding_kind"] for hit in hits] == ["knowledge", "chat"]
    assert pool.fetch.await_args_list[-1].args[2:4] == (8, [14])
    assert ollama.json.await_count == 2


async def test_stale_knowledge_revision_is_not_indexed():
    pool = AsyncMock()
    pool.fetchrow.return_value = {"id": 1, "revision": 1, "content": "original"}
    pool.fetchval.return_value = None
    state = SimpleNamespace(
        db=SimpleNamespace(require=lambda: pool),
        gate=SimpleNamespace(busy=False),
        ollama=SimpleNamespace(json=AsyncMock(return_value={"embeddings": [[1, 0]]})),
    )
    index = ChatIndex(state)
    index.enabled, index.key = True, "version"
    await index.index_document("qwen3-embedding:4b", index.key)
    pool.executemany.assert_not_awaited()
