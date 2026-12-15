CREATE SCHEMA mac_ai;

CREATE TABLE mac_ai.skills (
    name text PRIMARY KEY CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(name) <= 64),
    description text NOT NULL CHECK (length(description) BETWEEN 1 AND 1024),
    instructions text NOT NULL CHECK (length(instructions) BETWEEN 1 AND 24000),
    enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE mac_ai.skill_resources (
    skill_name text REFERENCES mac_ai.skills(name) ON DELETE CASCADE,
    path text CHECK (path ~ '^references/[a-z0-9-]+[.]md$'),
    content text NOT NULL CHECK (length(content) BETWEEN 1 AND 16000),
    PRIMARY KEY (skill_name, path)
);

CREATE TABLE mac_ai.tools (
    name text PRIMARY KEY CHECK (name ~ '^[a-zA-Z0-9_-]{1,64}$'),
    description text NOT NULL CHECK (length(description) BETWEEN 1 AND 4096),
    input_schema jsonb NOT NULL CHECK (
        jsonb_typeof(input_schema) = 'object'
        AND input_schema @> '{"type":"object"}'
    ),
    enabled boolean NOT NULL DEFAULT true
);

CREATE TABLE mac_ai.skill_tools (
    skill_name text REFERENCES mac_ai.skills(name) ON DELETE CASCADE,
    tool_name text REFERENCES mac_ai.tools(name) ON DELETE CASCADE,
    PRIMARY KEY (skill_name, tool_name)
);
