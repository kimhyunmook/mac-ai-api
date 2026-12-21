CREATE TABLE mac_ai.mcp_servers (
    id text PRIMARY KEY,
    transport text NOT NULL CHECK (transport IN ('stdio', 'http')),
    endpoint text,
    enabled boolean NOT NULL DEFAULT false,
    last_synced_at timestamptz,
    status text NOT NULL DEFAULT 'disconnected',
    CHECK ((transport = 'stdio' AND endpoint IS NULL) OR (transport = 'http' AND endpoint IS NOT NULL))
);

INSERT INTO mac_ai.mcp_servers(id, transport) VALUES ('filesystem','stdio');

ALTER TABLE mac_ai.tools
    ADD COLUMN mcp_server_id text REFERENCES mac_ai.mcp_servers(id),
    ADD COLUMN mcp_name text,
    ADD COLUMN output_schema jsonb,
    ADD COLUMN available boolean NOT NULL DEFAULT true,
    ADD COLUMN policy text NOT NULL DEFAULT 'builtin' CHECK (policy IN ('builtin','catalog','read','approved_write')),
    ADD COLUMN last_synced_at timestamptz,
    ADD UNIQUE (mcp_server_id, mcp_name);

CREATE TABLE mac_ai.mcp_tool_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    task_id uuid NOT NULL,
    tool_name text NOT NULL REFERENCES mac_ai.tools(name),
    status text NOT NULL,
    latency_ms double precision NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
