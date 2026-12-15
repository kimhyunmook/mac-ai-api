CREATE TABLE mac_ai.datasets (
    id text PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mac_ai.dataset_versions (
    dataset_id text NOT NULL REFERENCES mac_ai.datasets(id),
    version integer NOT NULL CHECK(version>0),
    digest text NOT NULL,
    manifest jsonb NOT NULL,
    validation jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(dataset_id,version),
    UNIQUE(dataset_id,digest)
);
CREATE TABLE mac_ai.training_jobs (
    id text PRIMARY KEY,
    dataset_id text NOT NULL,
    dataset_version integer NOT NULL,
    model_id text NOT NULL,
    status text NOT NULL CHECK(status IN ('queued','running','cancelling','cancelled','succeeded','failed','interrupted')),
    config jsonb NOT NULL,
    metrics jsonb NOT NULL DEFAULT '{}',
    failure text,
    owner_pid integer,
    owner_started double precision,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    FOREIGN KEY(dataset_id,dataset_version) REFERENCES mac_ai.dataset_versions(dataset_id,version)
);
CREATE UNIQUE INDEX training_one_active_job ON mac_ai.training_jobs((true))
    WHERE status IN ('queued','running','cancelling');
CREATE TABLE mac_ai.trained_model_versions (
    id text PRIMARY KEY,
    job_id text NOT NULL UNIQUE REFERENCES mac_ai.training_jobs(id),
    base_model text NOT NULL,
    artifact_path text NOT NULL,
    metadata jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
