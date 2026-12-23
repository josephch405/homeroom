-- HQ D1 migration 0003: Single-use Upload/Download Tickets + Private R2 File Metadata Index.
-- Enables zero-token-burn uploads/downloads for large HTML artifacts and binary files.

CREATE TABLE IF NOT EXISTS tickets (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  action       TEXT NOT NULL,                          -- upload | download
  target_kind  TEXT NOT NULL,                          -- artifact | file
  target_key   TEXT NOT NULL,                          -- artifact slug or R2 object key
  content_type TEXT NOT NULL DEFAULT '',
  max_bytes    INTEGER NOT NULL DEFAULT 1331200,
  meta_json    TEXT NOT NULL DEFAULT '{}',
  actor        TEXT NOT NULL,
  via          TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  consumed_at  TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_expires ON tickets (expires_at, consumed_at);

CREATE TABLE IF NOT EXISTS files (
  key          TEXT PRIMARY KEY,
  project_slug TEXT REFERENCES projects (slug),
  content_type TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  uploaded_by  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_project ON files (project_slug, updated_at);

INSERT INTO meta (key, value) VALUES ('schema_version', '3')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
