SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS relation_id,
           c.relkind = 'r' AND NOT c.relispartition AS ordinary
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND c.relname NOT IN ('local_owner', 'login_sessions')
      AND (n.nspname = 'mac_ai' OR (n.nspname = 'public' AND c.relname = '_sqlx_migrations'))
      AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
      AND pg_catalog.has_table_privilege(c.oid, 'SELECT')
