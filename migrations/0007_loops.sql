-- HQ D1 migration 0007: Loop Primitives (loops.v1).
-- Additive migration (D1 schema v7):
-- 1. `loops`: one row per recurring job across Agent routines, GitHub Actions, Cloudflare crons,
--    GCP schedulers, local scripts, and HQ crons, with cached health/failure rollups.
-- 2. `loop_runs`: append-only run heartbeats/history (auto-pruned to latest 50 per loop).

CREATE TABLE IF NOT EXISTS loops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project TEXT NOT NULL,
  project_slug TEXT REFERENCES projects(slug) ON DELETE SET NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  schedule_json TEXT NOT NULL,
  runner_kind TEXT NOT NULL,
  runner_ref TEXT NOT NULL,
  secrets_note TEXT NOT NULL DEFAULT '',
  inputs_json TEXT NOT NULL DEFAULT '[]',
  outputs_json TEXT NOT NULL DEFAULT '[]',
  effects_level TEXT NOT NULL,
  guardrails TEXT NOT NULL DEFAULT '',
  notify_json TEXT NOT NULL DEFAULT '{}',
  stale_after TEXT NOT NULL,
  stale_after_sec INTEGER NOT NULL,
  probe_json TEXT NOT NULL DEFAULT '{}',
  lifecycle_created TEXT NOT NULL,
  review_at TEXT,
  ends_at TEXT,
  end_rule TEXT NOT NULL DEFAULT '',
  asked_by TEXT NOT NULL,
  runs_per_week REAL NOT NULL DEFAULT 0,
  agent_session INTEGER NOT NULL DEFAULT 0,
  cost_notes TEXT NOT NULL DEFAULT '',
  managed INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  last_ok_at TEXT,
  last_result TEXT,
  last_summary TEXT NOT NULL DEFAULT '',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loops_status_proj
  ON loops (status, project, id);

CREATE INDEX IF NOT EXISTS idx_loops_project_slug
  ON loops (project_slug, status);

CREATE TABLE IF NOT EXISTS loop_runs (
  id TEXT PRIMARY KEY,
  loop_id TEXT NOT NULL REFERENCES loops(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  result TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  outputs_json TEXT NOT NULL DEFAULT '[]',
  run_ref TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loop_runs_loop_time
  ON loop_runs (loop_id, finished_at DESC);

INSERT INTO meta (key, value) VALUES ('schema_version', '7')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
