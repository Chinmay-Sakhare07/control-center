-- Command Center schema (Neon Postgres). Idempotent: safe to run repeatedly (npm run db:migrate).

-- One row per component per monitor run (every ~10 min). Pruned after 30 days by the runner.
CREATE TABLE IF NOT EXISTS check_results (
  id          bigserial PRIMARY KEY,
  run_id      uuid        NOT NULL,
  target_id   text        NOT NULL,          -- e.g. 'medinexus.api'
  project     text        NOT NULL,          -- medinexus | logbase | duologue | portfolio | infra
  component   text        NOT NULL,          -- human label
  kind        text        NOT NULL,          -- frontend | api | database | storage | freshness | ci | tls
  status      text        NOT NULL CHECK (status IN ('up','degraded','down','unknown')),
  latency_ms  integer,
  http_status integer,
  message     text        NOT NULL DEFAULT '',
  details     jsonb,
  checked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS check_results_target_time ON check_results (target_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS check_results_time ON check_results (checked_at DESC);

-- One row per seeder execution (written by seeders/common.py).
CREATE TABLE IF NOT EXISTS seed_runs (
  id           bigserial PRIMARY KEY,
  project      text        NOT NULL,
  trigger      text        NOT NULL DEFAULT 'schedule',   -- schedule | manual | local
  status       text        NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','partial','failed','skipped')),
  summary      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  error        text,
  run_url      text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS seed_runs_project_time ON seed_runs (project, started_at DESC);

-- Every record a seeder created, so seeded data is traceable, can be progressed on later
-- runs (e.g. an appointment booked today is checked in and billed after its slot passes),
-- and can be purged (seeders/purge.py).
CREATE TABLE IF NOT EXISTS seed_records (
  id          bigserial PRIMARY KEY,
  project     text        NOT NULL,
  kind        text        NOT NULL,          -- patient | appointment | bill | episode | log_batch
  ref         text        NOT NULL,          -- id in the target system
  state       text        NOT NULL,          -- seeder-defined lifecycle state
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  run_id      bigint      REFERENCES seed_runs(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project, kind, ref)
);
CREATE INDEX IF NOT EXISTS seed_records_state ON seed_records (project, kind, state);

-- Alert bookkeeping for Discord notifications (src/lib/alerts.ts): one row per target.
CREATE TABLE IF NOT EXISTS alert_state (
  target_id        text        PRIMARY KEY,
  status           text        NOT NULL,
  consecutive      integer     NOT NULL DEFAULT 1,   -- checks in a row at this status
  since            timestamptz NOT NULL DEFAULT now(),
  notified_status  text,                             -- last status we alerted about
  notified_at      timestamptz
);
