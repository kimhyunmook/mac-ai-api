ALTER TABLE mac_ai.dataset_versions ADD COLUMN source jsonb;

CREATE TABLE mac_ai.hf_import_jobs (
    id text PRIMARY KEY,
    repo text NOT NULL,
    revision text NOT NULL,
    license text,
    status text NOT NULL CHECK (status IN ('queued','downloading','processing','finalizing','succeeded','failed','cancelled','interrupted')),
    config jsonb NOT NULL,
    files jsonb NOT NULL,
    bytes_downloaded bigint NOT NULL DEFAULT 0,
    bytes_total bigint,
    stats jsonb,
    dataset_id text,
    dataset_version integer,
    owner_pid integer NOT NULL,
    owner_started double precision NOT NULL,
    failure text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    FOREIGN KEY (dataset_id, dataset_version) REFERENCES mac_ai.dataset_versions(dataset_id, version)
);

CREATE UNIQUE INDEX hf_one_active_import ON mac_ai.hf_import_jobs ((true))
WHERE status IN ('queued','downloading','processing','finalizing');
