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
SOURCE = """
 FROM mac_ai.chat_messages m JOIN mac_ai.chat_turns t ON t.id=m.turn_id
 LEFT JOIN mac_ai.chat_embeddings e ON e.turn_id=m.turn_id AND e.role=m.role
    AND e.model_key=$1 AND e.last_chunk
 WHERE t.status='completed' AND m.content<>''
"""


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
            row = await self.state.db.pool.fetchrow("SELECT * FROM mac_ai.embedding_settings WHERE singleton")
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
            "UPDATE mac_ai.embedding_settings SET active_tag=$1,enabled=$2,updated_at=now() WHERE singleton",
            tag,
            enabled,
        )
        self.active, self.enabled, self.key, self.dimensions = tag, enabled, key, dims
        self.error = None
        self.pending.set()

    async def status(self):
        counts = {}
        if self.state.db.pool:
            counts = dict(
                await self.state.db.pool.fetchrow(
                    "SELECT count(*) AS total,count(e.turn_id) AS indexed" + SOURCE, self.key
                )
            )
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
                    dims = await self.state.db.pool.fetchval(
                        "SELECT cardinality(embedding) FROM mac_ai.chat_embeddings WHERE model_key=$1 LIMIT 1", key
                    )
                    if tag != self.active or not self.enabled:
                        continue
                    self.key, self.dimensions = key, dims
                self.error = None
                while self.enabled and key == self.key:
                    if self.state.gate.busy:
                        await asyncio.sleep(0.5)
                        continue
                    if not await self.index_next(tag, key):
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

    async def index_next(self, tag, key):
        pool = self.state.db.require()
        row = await pool.fetchrow(
            "SELECT m.turn_id,m.role,m.content"
            + SOURCE
            + " AND e.turn_id IS NULL ORDER BY m.turn_id DESC,m.role DESC LIMIT 1",
            key,
        )
        if not row:
            return False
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
            await pool.executemany(
                """INSERT INTO mac_ai.chat_embeddings(model_key,turn_id,role,start_char,end_char,last_chunk,embedding)
                   SELECT $1,m.turn_id,m.role,$4,$5,$6,$7 FROM mac_ai.chat_messages m
                   WHERE m.turn_id=$2 AND m.role=$3 ON CONFLICT DO NOTHING""",
                [
                    (key, row["turn_id"], row["role"], i, j, j == len(content), v)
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
        scope = """ FROM mac_ai.chat_embeddings e JOIN mac_ai.chat_turns t ON t.id=e.turn_id
            WHERE e.model_key=$1 AND t.session_id=$2 AND t.status='completed'
              AND NOT (t.id=ANY($3::bigint[]))"""
        pool = self.state.db.require()
        try:
            async with asyncio.timeout(8):
                if not await pool.fetchval("SELECT EXISTS(SELECT 1" + scope + ")", *args):
                    return ""
                activity.report("rag")
                if await identity(self.state, tag) != key:
                    self.pending.set()
                    raise ValueError("embedding model changed")
                query = (
                    "Instruct: Retrieve relevant prior chat passages for the current question.\nQuery: " + prompt[:1200]
                )
                (vector,) = await embed(self.state, tag, [query])
                rows = await pool.fetch(
                    """WITH ranked AS (
                       SELECT e.turn_id,e.role,e.start_char,e.end_char,
                         (SELECT sum(x*y) FROM unnest(e.embedding,$4::real[]) AS u(x,y)) AS score"""
                    + scope
                    + """ AND cardinality(e.embedding)=cardinality($4::real[])
                       ORDER BY score DESC LIMIT 6)
                       SELECT r.turn_id,r.role,substring(m.content FROM r.start_char+1 FOR r.end_char-r.start_char) AS excerpt
                       FROM ranked r JOIN mac_ai.chat_messages m USING(turn_id,role)
                       WHERE r.score>=0.35 ORDER BY r.score DESC""",
                    *args,
                    vector,
                )
                if not self.enabled or key != self.key:
                    return ""
                hits = []
                for row in rows:
                    if any(h["turn_id"] == row["turn_id"] and h["role"] == row["role"] for h in hits):
                        continue
                    candidate = json.dumps([*hits, dict(row)], ensure_ascii=False)
                    if len(candidate.encode()) <= budget and len(hits) < 3:
                        hits.append(dict(row))
                activity.report("rag", count=len(hits))
                return json.dumps(hits, ensure_ascii=False) if hits else ""
        except Exception as exc:
            logger.warning("Chat recall skipped: %s", type(exc).__name__)
            activity.report("rag", failed=True)
            return ""
