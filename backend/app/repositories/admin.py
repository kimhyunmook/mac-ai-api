PAGE_SIZE = 25
VALUE_LIMIT = 4096

TABLES = """
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS relation_id
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND (n.nspname = 'mac_ai' OR (n.nspname = 'public' AND c.relname = '_sqlx_migrations'))
      AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
      AND pg_catalog.has_table_privilege(c.oid, 'SELECT')
    ORDER BY n.nspname, c.relname
"""

COLUMNS = """
    SELECT a.attname AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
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


async def explore_tables(pool, selected, page, *, key=None):
    async with pool.acquire() as connection, connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL statement_timeout = '5s'")
        catalog = {f"{row['schema_name']}.{row['table_name']}": row for row in await connection.fetch(TABLES)}
        tables = [{"id": key, "schema": row["schema_name"], "name": row["table_name"]} for key, row in catalog.items()]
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
        order = ", ".join(key_columns) or "tableoid, ctid"
        source = identifier(relation["schema_name"]) + "." + identifier(relation["table_name"])
        fields = ", ".join(f"left({identifier(col['name'])}::text, {VALUE_LIMIT + 1})" for col in columns)
        projection = (
            f"SELECT ARRAY[{fields}]::text[] AS cells, ARRAY[{', '.join(key_fields)}] AS record_key FROM {source}"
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
                    {"name": col["name"], "type": col["data_type"], "primary": bool(col["key_position"])}
                    for col in columns
                ],
                "rows": [record["cells"] for record in records[:PAGE_SIZE]],
                "rowKeys": [record["record_key"] for record in records[:PAGE_SIZE]],
                "page": page,
                "pageSize": PAGE_SIZE,
                "hasMore": len(records) > PAGE_SIZE and page < 85_000_000,
                "valueLimit": VALUE_LIMIT,
            },
        }
