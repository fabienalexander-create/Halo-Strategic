-- Operations: daily problem alert and weekly database backups (Fabien approved, 6 Dec 2026).
-- Additive only: two new tables, nothing existing is changed.
--
-- ops_digest_runs: one row per day the alert check ran, so the alert email goes at most once a day.
-- db_backups: one row per weekly backup: where the file is kept (Netlify Blobs store "db-backups"),
-- how many rows each table had, and whether it worked.
--
-- Rollback (safe at any time; nothing references these tables):
--   DROP TABLE ops_digest_runs; DROP TABLE db_backups;

CREATE TABLE ops_digest_runs (
  run_date DATE PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  issues INTEGER NOT NULL DEFAULT 0,
  emailed BOOLEAN NOT NULL DEFAULT false,
  summary JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE db_backups (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL CHECK (status IN ('OK', 'FAILED')),
  blob_key TEXT,
  bytes INTEGER,
  table_counts JSONB NOT NULL DEFAULT '{}',
  error_message TEXT,
  CHECK ((status = 'OK') = (blob_key IS NOT NULL))
);
CREATE INDEX idx_db_backups_created ON db_backups (created_at DESC);
