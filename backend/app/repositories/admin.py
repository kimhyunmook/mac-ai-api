import re

import asyncpg
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

# Tables owned by the application migrations must remain available on restart.
PROTECTED = frozenset(
    """
    chat_sessions chat_turns chat_messages chat_embeddings embedding_settings knowledge_documents knowledge_embeddings skills skill_resources tools skill_tools
    model_catalog model_settings runtime_model_catalog datasets dataset_versions
    training_jobs trained_model_versions hf_import_jobs mcp_servers mcp_tool_events
    _sqlx_migrations
""".split()
)
TYPES = {
    "text": "text",
    "integer": "integer",
    "bigint": "bigint",
    "numeric": "numeric",
    "boolean": "boolean",
    "date": "date",
    "timestamptz": "timestamptz",
    "jsonb": "jsonb",
    "uuid": "uuid",
}

PAGE_SIZE = 25
VALUE_LIMIT = 4096

TABLES = """
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS relation_id,
           c.relkind = 'r' AND NOT c.relispartition AS ordinary
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND (n.nspname = 'mac_ai' OR (n.nspname = 'public' AND c.relname = '_sqlx_migrations'))
      AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
      AND pg_catalog.has_table_privilege(c.oid, 'SELECT')
"""
TABLE_LIST = TABLES + " ORDER BY c.oid DESC"

COLUMNS = """
    SELECT a.attname AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
           a.attnotnull AS required, a.atthasdef AS has_default,
           (a.attidentity <> '' OR a.attgenerated <> '') AS generated,
           k.ordinality AS key_position
    FROM pg_catalog.pg_attribute a
    LEFT JOIN LATERAL (
        SELECT key.ordinality FROM pg_catalog.pg_index i
        CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS key(attnum, ordinality)
        WHERE i.indrelid = a.attrelid AND i.indisprimary
          AND key.attnum = a.attnum AND key.ordinality <= i.indnkeyatts
    ) k ON true
    WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum
"""


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def descending_order(columns, keys):
    by_name = {col["name"]: col["data_type"] for col in columns}
    time_names = (
        "created_at",
        "created_on",
        "inserted_at",
        "installed_on",
        "created",
        "updated_at",
        "timestamp",
        "started_at",
        "last_synced_at",
        "finished_at",
    )
    names = [name for name in time_names if by_name.get(name, "").startswith(("timestamp", "date"))][:1]
    if not names and by_name.get("id") in ("integer", "bigint", "smallint"):
        names.append("id")
    if not names and not any(col["data_type"] in ("integer", "bigint", "smallint") for col in keys):
        names.append("xmin")
    names.extend(col["name"] for col in keys if col["name"] not in names)
    # A physical tie-breaker is needed when no primary key exists.
    if not keys:
        names.extend(["tableoid", "ctid"])
    fields = ["src.xmin::text::bigint" if name == "xmin" else f"src.{identifier(name)}" for name in names]
    order = ", ".join(f"{field} DESC NULLS LAST" for field in fields)
    return order, names


def editable(col):
    return not col["generated"] and col["data_type"] in set(TYPES.values()) | {"timestamp with time zone"}


async def explore_tables(pool, selected, page, *, key=None):
    async with pool.acquire() as connection, connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL statement_timeout = '5s'")
        catalog = {f"{row['schema_name']}.{row['table_name']}": row for row in await connection.fetch(TABLE_LIST)}
        tables = [
            {
                "id": name,
                "schema": row["schema_name"],
                "name": row["table_name"],
                "dropId": row["relation_id"] if deletable(row) else None,
            }
            for name, row in catalog.items()
        ]
        if selected is None:
            selected = "mac_ai.chat_sessions" if "mac_ai.chat_sessions" in catalog else next(iter(catalog), None)
            page = 1
        if selected not in catalog:
            return {"tables": tables, "data": None}

        relation = catalog[selected]
        columns = await connection.fetch(COLUMNS, relation["relation_id"])
        keys = sorted((col for col in columns if col["key_position"]), key=lambda col: col["key_position"])
        key_columns = [identifier(col["name"]) for col in keys]
        key_fields = [f"{name}::text" for name in key_columns] or ["tableoid::text", "ctid::text", "xmin::text"]
        order, order_names = descending_order(columns, keys)
        source = identifier(relation["schema_name"]) + "." + identifier(relation["table_name"])
        fields = ", ".join(f"left({identifier(col['name'])}::text, {VALUE_LIMIT + 1})" for col in columns)
        projection = (
            f"SELECT ARRAY[{fields}]::text[] AS cells, ARRAY[{', '.join(key_fields)}] AS record_key, "
            f"ARRAY[ctid::text, xmin::text] AS revision FROM {source} AS src"
        )
        if key is None:
            records = await connection.fetch(
                f"{projection} ORDER BY {order} LIMIT $1 OFFSET $2", PAGE_SIZE + 1, (page - 1) * PAGE_SIZE
            )
        else:
            if len(key) != len(key_fields):
                return {"tables": tables, "data": None}
            predicates = " AND ".join(f'{field} COLLATE "C" = ${index}' for index, field in enumerate(key_fields, 1))
            records = await connection.fetch(f"{projection} WHERE {predicates} LIMIT 1", *key)
        return {
            "tables": tables,
            "data": {
                "id": selected,
                "columns": [
                    {
                        "name": col["name"],
                        "type": col["data_type"],
                        "primary": bool(col["key_position"]),
                        "editable": editable(col),
                        "required": col["required"],
                        "hasDefault": col["has_default"],
                    }
                    for col in columns
                ],
                "rows": [record["cells"] for record in records[:PAGE_SIZE]],
                "orderBy": order_names,
                "revisions": [record["revision"] for record in records[:PAGE_SIZE]] if deletable(relation) else None,
                "rowKeys": [record["record_key"] for record in records[:PAGE_SIZE]],
                "page": page,
                "pageSize": PAGE_SIZE,
                "hasMore": len(records) > PAGE_SIZE and page < 85_000_000,
                "valueLimit": VALUE_LIMIT,
            },
        }


def valid_name(name):
    return bool(re.fullmatch(r"[^\W\d]\w*", name)) and len(name.encode()) <= 63


def deletable(row):
    name = row["table_name"]
    return row["schema_name"] == "mac_ai" and row["ordinary"] and valid_name(name) and name not in PROTECTED


class NamedObject(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=63)

    @field_validator("name")
    @classmethod
    def check_name(cls, value):
        if not valid_name(value):
            raise ValueError("Invalid identifier")
        return value


class Column(NamedObject):
    type: str
    required: StrictBool = False

    @field_validator("type")
    @classmethod
    def check_type(cls, value):
        if value not in TYPES:
            raise ValueError("Invalid column type")
        return value


class CreateTable(NamedObject):
    columns: list[Column] = Field(max_length=64)
    auto_id: StrictBool = True

    @model_validator(mode="after")
    def check_columns(self):
        names = (["id"] if self.auto_id else []) + [col.name for col in self.columns]
        if not names or len(set(names)) != len(names):
            raise ValueError("Missing or duplicate columns")
        return self


class Target(NamedObject):
    relation_id: int = Field(strict=True, gt=0, le=4294967295)


class RenameTable(Target):
    new_name: str

    @field_validator("new_name")
    @classmethod
    def validate_new_name(cls, value):
        if not valid_name(value) or value in PROTECTED:
            raise ValueError("Invalid table name")
        return value


class DropTable(Target):
    confirmation: str = Field(max_length=70)


class InsertRecord(Target):
    values: dict[str, str | None] = Field(max_length=128)


class DeleteRecord(Target):
    revision: tuple[str, str]


class UpdateRecord(DeleteRecord):
    values: dict[str, str | None] = Field(min_length=1, max_length=128)


async def write_record(conn, target, body):
    params = []
    fields, casts = [], []
    if isinstance(body, (InsertRecord, UpdateRecord)):
        columns = await conn.fetch(COLUMNS, body.relation_id)
        allowed = {col["name"]: col["data_type"] for col in columns if editable(col)}
        for name, value in body.values.items():
            if name not in allowed or (value is not None and "\0" in value):
                raise HTTPException(422, "변경할 수 없는 컬럼 또는 값입니다.")
            params.append(value)
            fields.append(identifier(name))
            casts.append(f"${len(params)}::text::{allowed[name]}")
    if isinstance(body, InsertRecord):
        values = f"({', '.join(fields)}) VALUES ({', '.join(casts)})" if fields else "DEFAULT VALUES"
        sql = f"INSERT INTO {target} {values}"
    else:
        if isinstance(body, UpdateRecord):
            assignments = ", ".join(f"{field} = {cast}" for field, cast in zip(fields, casts, strict=True))
            sql = f"UPDATE ONLY {target} SET {assignments}"
        else:
            sql = f"DELETE FROM ONLY {target}"
        sql += f" WHERE ctid = ${len(params) + 1}::text::tid AND xmin::text = ${len(params) + 2}"
        params.extend(body.revision)
    if await conn.fetchval(sql + " RETURNING 1", *params) != 1:
        raise HTTPException(409, "행이 변경되었거나 삭제되었습니다. 새로고침 후 다시 시도하세요.")


async def change_table(pool, body: CreateTable | DropTable | RenameTable | InsertRecord | UpdateRecord | DeleteRecord):
    if body.name in PROTECTED:
        raise HTTPException(403, "앱에서 사용하는 테이블은 변경할 수 없습니다.")
    target = "mac_ai." + identifier(body.name)
    table_id = "mac_ai." + body.name
    try:
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("SET LOCAL lock_timeout = '2s'")
            await conn.execute("SET LOCAL statement_timeout = '5s'")
            if isinstance(body, CreateTable):
                fields = ["id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY"] if body.auto_id else []
                fields.extend(
                    f"{identifier(col.name)} {TYPES[col.type]}" + (" NOT NULL" if col.required else "")
                    for col in body.columns
                )
                await conn.execute(f"CREATE TABLE {target} ({', '.join(fields)})")
            else:
                if isinstance(body, DropTable) and body.confirmation != table_id:
                    raise HTTPException(422, "삭제할 테이블의 전체 이름이 일치하지 않습니다.")
                lock = "ACCESS EXCLUSIVE" if isinstance(body, (DropTable, RenameTable)) else "ROW EXCLUSIVE"
                await conn.execute(f"LOCK TABLE ONLY {target} IN {lock} MODE")
                row = await conn.fetchrow(TABLES + " AND c.oid = $1", body.relation_id)
                if not row or not deletable(row) or row["table_name"] != body.name:
                    raise HTTPException(409, "테이블이 변경되었습니다. 목록을 새로고침하세요.")
                if isinstance(body, DropTable):
                    await conn.execute(f"DROP TABLE {target} RESTRICT")
                elif isinstance(body, RenameTable):
                    await conn.execute(f"ALTER TABLE {target} RENAME TO {identifier(body.new_name)}")
                    table_id = "mac_ai." + body.new_name
                else:
                    await write_record(conn, target, body)
    except asyncpg.PostgresError as exc:
        errors = {
            "23505": "이미 사용 중인 고유 값입니다.",
            "23502": "필수 컬럼 값을 입력하세요.",
            "23503": "다른 데이터와의 참조 관계를 확인하세요.",
            "23514": "컬럼의 제약 조건을 확인하세요.",
            "42P07": "이미 사용 중인 테이블 이름입니다.",
            "42701": "중복되거나 시스템에서 예약된 컬럼 이름입니다.",
            "42P01": "테이블을 찾을 수 없습니다. 목록을 새로고침하세요.",
            "2BP01": "다른 객체가 참조하는 테이블은 삭제할 수 없습니다.",
            "42501": "데이터베이스 계정에 변경 권한이 없습니다.",
            "55P03": "테이블이 사용 중입니다. 잠시 후 다시 시도하세요.",
        }
        if exc.sqlstate.startswith("22"):
            raise HTTPException(422, "입력값의 형식과 범위를 확인하세요.") from exc
        raise HTTPException(
            403 if exc.sqlstate == "42501" else 409,
            errors.get(exc.sqlstate, "테이블을 변경하지 못했습니다. 이름과 DB 상태를 확인하세요."),
        ) from exc
    return {"id": table_id}
