-- HQ D1 migration 0004: Live per-client OAuth capability controls.
-- Allows toggling write / artifact-publish / pause permissions for already-connected
-- MCP OAuth grants directly from /clients without requiring OAuth re-authorization.

CREATE TABLE IF NOT EXISTS oauth_client_policies (
  policy_key      TEXT PRIMARY KEY,           -- "grant:<grantId>" or "actor:<actorName>"
  label           TEXT NOT NULL DEFAULT '',
  allow_write     INTEGER,                    -- 1 = allow, 0 = deny, NULL = inherit token grant
  allow_artifacts INTEGER,                    -- 1 = allow, 0 = deny, NULL = inherit token grant
  disabled        INTEGER NOT NULL DEFAULT 0, -- 1 = paused kill-switch (blocks all MCP tools)
  updated_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

INSERT INTO meta (key, value) VALUES ('schema_version', '4')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
