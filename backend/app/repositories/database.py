import hashlib
import json
import re
import time

import asyncpg

from app.core.config import resources


class Database:
    def __init__(self):
        self.pool = None

    async def connect(self, url):
        async def setup(connection):
            for kind in ("json", "jsonb"):
                await connection.set_type_codec(kind, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")

        self.pool = await asyncpg.create_pool(url, min_size=1, max_size=4, command_timeout=10, init=setup)
        async with self.pool.acquire() as db:
            # Interoperate with the existing SQLx migration history; never rewrite applied migrations.
            await db.execute("SELECT pg_advisory_lock(739214821)")
            try:
                await db.execute("""CREATE TABLE IF NOT EXISTS _sqlx_migrations (
                    version bigint PRIMARY KEY, description text NOT NULL, installed_on timestamptz NOT NULL DEFAULT now(),
                    success boolean NOT NULL, checksum bytea NOT NULL, execution_time bigint NOT NULL)""")
                for migration in sorted((resources() / "migrations").glob("*.sql")):
                    version = int(migration.name.split("_")[0])
                    raw = migration.read_bytes()
                    checksum = hashlib.sha384(raw).digest()
                    applied = await db.fetchrow(
                        "SELECT checksum,success FROM _sqlx_migrations WHERE version=$1", version
                    )
                    if applied:
                        if not applied["success"] or bytes(applied["checksum"]) != checksum:
                            raise RuntimeError(f"Migration checksum mismatch: {migration.name}")
                        continue
                    started = time.monotonic_ns()
                    async with db.transaction():
                        await db.execute(raw.decode())
                        await db.execute(
                            "INSERT INTO _sqlx_migrations(version,description,success,checksum,execution_time) VALUES($1,$2,true,$3,$4)",
                            version,
                            migration.stem.split("_", 1)[1].replace("_", " "),
                            checksum,
                            time.monotonic_ns() - started,
                        )
                await self.seed(db)
            finally:
                await db.execute("SELECT pg_advisory_unlock(739214821)")

    async def seed(self, db):
        tool = "read_skill_reference"
        schema = {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
            "additionalProperties": False,
        }
        await db.execute(
            "INSERT INTO mac_ai.tools(name,description,input_schema) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            tool,
            "Read a Markdown reference in the selected skill",
            schema,
        )
        for name in ("rust-code-review", "gui-ui-design"):
            package = resources() / "skills" / name
            text = (package / "SKILL.md").read_text()
            front, body = text.removeprefix("---\n").split("\n---\n", 1)
            metadata = dict(re.findall(r"^(name|description): (.+)$", front, re.M))
            await db.execute(
                "INSERT INTO mac_ai.skills(name,description,instructions) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                name,
                metadata["description"],
                body.strip(),
            )
            for reference in (package / "references").glob("*.md"):
                await db.execute(
                    "INSERT INTO mac_ai.skill_resources(skill_name,path,content) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                    name,
                    str(reference.relative_to(package)),
                    reference.read_text(),
                )
            await db.execute(
                "INSERT INTO mac_ai.skill_tools(skill_name,tool_name) VALUES($1,$2) ON CONFLICT DO NOTHING", name, tool
            )

    async def close(self):
        if self.pool:
            await self.pool.close()

    def require(self):
        from fastapi import HTTPException

        if not self.pool:
            raise HTTPException(503, "Session database is not configured")
        return self.pool
