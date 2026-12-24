"""Background chat indexing and session-scoped semantic recall."""

import asyncio
import json
import logging
import math

from app.runtime import activity

logger = logging.getLogger(__name__)
CATALOG = {
    "qwen3-embedding:4b": (2.5, 8, "한국어와 코드 검색 · 권장"),
    "qwen3-embedding:0.6b": (0.64, 4, "작은 메모리 사용량과 빠른 색인"),
    "qwen3-embedding:8b": (4.7, 16, "다국어 문서와 코드 검색 · 고성능"),
}


async def identity(state, tag):
    if tag not in CATALOG:
        raise ValueError("unknown local embedding model")
    entries = (await state.ollama.json("/api/tags"))["models"]
    digest = next((m.get("digest") for m in entries if m.get("name") == tag), None)
    if not digest:
        raise ValueError("missing embedding model")
    return f"v1:{tag}:{digest}"


async def embed(state, tag, texts):
    response = await state.ollama.json(
        "/api/embed",
        {
            "model": tag,
            "input": texts,
            "truncate": False,
            "options": {"num_ctx": 4096},
        },
    )
    vectors = response["embeddings"]
    if len(vectors) != len(texts) or not vectors or not 0 < len(vectors[0]) <= 8192:
        raise ValueError("invalid embedding batch")
    for vector in vectors:
        if len(vector) != len(vectors[0]) or not math.isclose(math.hypot(*vector), 1.0, abs_tol=0.001):
            raise ValueError("invalid normalized embedding")
    return vectors


class ChatIndex:
    def __init__(self, state):
        self.state = state
        self.active = self.key = self.dimensions = self.error = self.worker = None
        self.enabled = False
        self.pending = asyncio.Event()

    async def start(self):
        if self.state.db.pool:
            row = await self.state.db.pool.fetchrow("services.embeddings.start.embedding_settings")
            self.active, self.enabled = row["active_tag"], row["enabled"]
            self.worker = asyncio.create_task(self.run())
            self.pending.set()

    async def close(self):
        if self.worker:
            self.worker.cancel()
            await asyncio.gather(self.worker, return_exceptions=True)

    async def configure(self, tag, enabled):
        key, dims = self.key, self.dimensions
        if enabled:
            key = await identity(self.state, tag)
            dims = len((await embed(self.state, tag, ["연결 확인"]))[0])
        await self.state.db.require().execute(
            "services.embeddings.configure.embedding_settings",
            tag,
            enabled,
        )
        self.active, self.enabled, self.key, self.dimensions = tag, enabled, key, dims
        self.error = None
        self.pending.set()

    async def status(self):
        counts = {}
        if self.state.db.pool:
            counts = dict(await self.state.db.pool.fetchrow("services.embeddings.status.chat_messages", self.key))
        return {
            "active": self.active,
            "enabled": self.enabled,
            "dimensions": self.dimensions,
            "error": self.error,
            "catalog": [
                {"tag": tag, "download_gb": size, "recommended_ram_gb": ram, "description": description}
                for tag, (size, ram, description) in CATALOG.items()
            ],
            **counts,
        }

    async def run(self):
        while True:
            await self.pending.wait()
            self.pending.clear()
            if not self.enabled:
                continue
            tag = self.active
            try:
                async with asyncio.timeout(8):
                    key = await identity(self.state, tag)
                if tag != self.active or not self.enabled:
                    continue
                if key != self.key:
                    dims = await self.state.db.pool.fetchval("services.embeddings.run.chat_embeddings", key)
                    if tag != self.active or not self.enabled:
                        continue
                    self.key, self.dimensions = key, dims
                self.error = None
                while self.enabled and key == self.key:
                    if self.state.gate.busy:
                        await asyncio.sleep(0.5)
                        continue
                    if not await self.index_document(tag, key) and not await self.index_next(tag, key):
                        break
                    await asyncio.sleep(0.1)
            except Exception as exc:
                if self.enabled and tag == self.active:
                    logger.warning("Chat index unavailable: %s", type(exc).__name__)
                    self.error = "색인 대기 중입니다. Ollama와 모델 설치 상태를 확인하세요."
                    try:
                        await asyncio.wait_for(self.pending.wait(), 60)
                    except TimeoutError:
                        self.pending.set()

    async def index_document(self, tag, key):
        row = await self.state.db.require().fetchrow(
            "services.embeddings.index_document.knowledge_documents",
            key,
        )
        if not row:
            return False
        return await self.index_text(tag, key, row, knowledge=True)

    async def index_next(self, tag, key):
        pool = self.state.db.require()
        row = await pool.fetchrow(
            "services.embeddings.index_next.chat_messages",
            key,
        )
        if not row:
            return False
        return await self.index_text(tag, key, row, knowledge=False)

    async def index_text(self, tag, key, row, *, knowledge):
        pool = self.state.db.require()
        content = row["content"]
        start = 0
        while self.enabled and key == self.key:
            if self.state.gate.busy:
                await asyncio.sleep(0.5)
                continue
            chunks = []
            for _ in range(4):
                end = min(len(content), start + 900)
                chunks.append((start, end))
                if end == len(content):
                    break
                start = end - 120
            async with asyncio.timeout(90):
                vectors = await embed(self.state, tag, [content[i:j] for i, j in chunks])
            if not self.enabled or key != self.key:
                return False
            if self.dimensions and len(vectors[0]) != self.dimensions:
                raise ValueError("model dimension changed")
            self.dimensions = len(vectors[0])
            if knowledge:
                # Lock the revision until the batch commits. An edit invalidates its old vectors.
                result = await pool.fetchval(
                    "services.embeddings.index_text.knowledge_documents",
                    row["id"],
                    row["revision"],
                )
                if not result:
                    return True
            await pool.executemany(
                "services.embeddings.index_text.knowledge_embeddings"
                if knowledge
                else "services.embeddings.index_text.chat_embeddings",
                [
                    (
                        key,
                        row["id"] if knowledge else row["turn_id"],
                        row["revision"] if knowledge else row["role"],
                        i,
                        j,
                        j == len(content),
                        v,
                    )
                    for (i, j), v in zip(chunks, vectors, strict=True)
                ],
            )
            if end == len(content):
                break
        return True

    async def recall(self, session, prompt, recent, budget):
        if not self.enabled or not self.key or budget < 160:
            return ""
        tag, key = self.active, self.key
        args = [key, int(session), [int(i) for i in recent]]

        pool = self.state.db.require()
        try:
            async with asyncio.timeout(8):
                if not await pool.fetchval("services.embeddings.recall.chat_embeddings", *args):
                    return ""
                activity.report("rag")
                if await identity(self.state, tag) != key:
                    self.pending.set()
                    raise ValueError("embedding model changed")
                query = (
                    "Instruct: Retrieve relevant knowledge documents and prior chat passages for the current question.\nQuery: "
                    + prompt[:1200]
                )
                (vector,) = await embed(self.state, tag, [query])
                documents = await pool.fetch(
                    "services.embeddings.recall.knowledge_embeddings",
                    key,
                    vector,
                )
                rows = await pool.fetch(
                    "services.embeddings.recall.chat_embeddings2",
                    *args,
                    vector,
                )
                if not self.enabled or key != self.key:
                    return ""
                hits = []
                for doc in documents:
                    if doc["score"] < 0.35 or len(hits) >= 2:
                        break
                    hit = {k: v for k, v in doc.items() if k != "score"}
                    if any(h["document_id"] == hit["document_id"] for h in hits):
                        continue
                    while hit["excerpt"] and len(json.dumps([*hits, hit], ensure_ascii=False).encode()) > budget:
                        hit["excerpt"] = hit["excerpt"][:-100]
                    if hit["excerpt"]:
                        hits.append(hit)
                if documents:
                    activity.report("knowledge", count=len(hits))
                chat = []
                for row in rows:
                    if any(h["turn_id"] == row["turn_id"] and h["role"] == row["role"] for h in chat):
                        continue
                    hit = {"embedding_kind": "chat", **dict(row)}
                    candidate = json.dumps([*hits, *chat, hit], ensure_ascii=False)
                    if len(candidate.encode()) <= budget and len(chat) < 3:
                        chat.append(hit)
                activity.report("rag", count=len(chat))
                hits.extend(chat)
                return json.dumps(hits, ensure_ascii=False) if hits else ""
        except Exception as exc:
            logger.warning("Chat recall skipped: %s", type(exc).__name__)
            activity.report("rag", failed=True)
            return ""
