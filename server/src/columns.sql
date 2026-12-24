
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
