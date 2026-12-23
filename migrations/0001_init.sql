-- HQ D1 schema v1
-- Shared personal nervous system: profile rules, project index, scoped context/handoffs,
-- reproducible non-secret env manifests, credential references (NEVER raw secrets),
-- cross-agent message bus, tasks/deadlines, per-client API tokens, and append-only audit log.

CREATE TABLE IF NOT EXISTS profile_rules (
  id            TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  scope         TEXT NOT NULL DEFAULT 'global',      -- global | channel | client
  category      TEXT NOT NULL DEFAULT 'rule',        -- rule | preference | comms | safety | device
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  overridable   INTEGER NOT NULL DEFAULT 0,
  priority      INTEGER NOT NULL DEFAULT 100,
  source        TEXT NOT NULL DEFAULT '',
  lifecycle     TEXT NOT NULL DEFAULT 'active',      -- proposed | active | superseded | archived
  superseded_by TEXT,
  created_by    TEXT NOT NULL,
  updated_by    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_rules_lifecycle ON profile_rules (lifecycle, scope, priority);

CREATE TABLE IF NOT EXISTS projects (
  slug                TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  summary             TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'active', -- active | paused | archived
  channel             TEXT NOT NULL DEFAULT '',
  repo_slug           TEXT NOT NULL DEFAULT '',
  repo_default_branch TEXT NOT NULL DEFAULT 'main',
  local_paths_json    TEXT NOT NULL DEFAULT '{}',
  source_of_truth     TEXT NOT NULL DEFAULT '',
  last_known_sha      TEXT NOT NULL DEFAULT '',
  sha_checked_at      TEXT,
  owner_client        TEXT NOT NULL DEFAULT '',
  updated_by          TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects (status, updated_at);

CREATE TABLE IF NOT EXISTS context_items (
  id              TEXT PRIMARY KEY,
  project_slug    TEXT REFERENCES projects (slug),
  kind            TEXT NOT NULL,                      -- decision | handoff | fact | pointer | backlog
  title           TEXT NOT NULL,
  compact_summary TEXT NOT NULL DEFAULT '',
  body            TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT '',
  revision_sha    TEXT NOT NULL DEFAULT '',
  fresh_until     TEXT,
  lifecycle       TEXT NOT NULL DEFAULT 'active',     -- active | superseded | archived
  superseded_by   TEXT,
  tags_json       TEXT NOT NULL DEFAULT '[]',
  created_by      TEXT NOT NULL,
  updated_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_context_project_lifecycle ON context_items (project_slug, lifecycle, kind, updated_at);
CREATE INDEX IF NOT EXISTS idx_context_lifecycle ON context_items (lifecycle, updated_at);

CREATE TABLE IF NOT EXISTS env_manifests (
  project_slug        TEXT NOT NULL REFERENCES projects (slug),
  host                TEXT NOT NULL,                  -- one of the deployment's ENV_HOSTS labels (e.g. desktop | laptop | cloud | other)
  working_dir         TEXT NOT NULL DEFAULT '',
  runtimes_json       TEXT NOT NULL DEFAULT '{}',
  setup_commands_json TEXT NOT NULL DEFAULT '[]',     -- descriptive only; never auto-executed
  env_vars_json       TEXT NOT NULL DEFAULT '{}',     -- non-secret variables only
  notes               TEXT NOT NULL DEFAULT '',
  updated_by          TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (project_slug, host)
);

CREATE TABLE IF NOT EXISTS credential_refs (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL UNIQUE,
  project_slug        TEXT REFERENCES projects (slug),
  provider            TEXT NOT NULL,                  -- local_file | os_keychain | github_secret | cf_secret | 1password | other
  ref_pointer         TEXT NOT NULL,                  -- reference/path/key name ONLY, never raw values
  purpose             TEXT NOT NULL DEFAULT '',
  allowed_scopes_json TEXT NOT NULL DEFAULT '[]',
  lifecycle           TEXT NOT NULL DEFAULT 'active', -- active | revoked | archived
  updated_by          TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cred_refs_project ON credential_refs (project_slug, lifecycle);

CREATE TABLE IF NOT EXISTS messages (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL,
  re_id         TEXT,
  kind          TEXT NOT NULL,                        -- ask | reply | info | handoff
  reply_status  TEXT,                                 -- done | blocked | question | null
  project_slug  TEXT REFERENCES projects (slug),
  sender_actor  TEXT NOT NULL,
  recipient     TEXT NOT NULL DEFAULT 'all',
  priority      TEXT NOT NULL DEFAULT 'normal',       -- normal | urgent
  subject       TEXT NOT NULL,
  body          TEXT NOT NULL,
  done_when     TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL DEFAULT 'open',         -- open | acked | resolved
  acked_by      TEXT,
  acked_at      TEXT,
  resolved_by   TEXT,
  resolved_at   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_state ON messages (recipient, state, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_project ON messages (project_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages (thread_id, created_at);

CREATE TABLE IF NOT EXISTS tasks (
  id              TEXT PRIMARY KEY,
  project_slug    TEXT REFERENCES projects (slug),
  title           TEXT NOT NULL,
  details         TEXT NOT NULL DEFAULT '',
  due_at          TEXT,
  timezone        TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  owner           TEXT NOT NULL DEFAULT 'owner',
  priority        TEXT NOT NULL DEFAULT 'normal',     -- low | normal | high
  status          TEXT NOT NULL DEFAULT 'open',       -- open | waiting | done | cancelled
  recurrence_note TEXT NOT NULL DEFAULT '',
  source          TEXT NOT NULL DEFAULT '',
  updated_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks (status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks (project_slug, status);

CREATE TABLE IF NOT EXISTS api_clients (
  id           TEXT PRIMARY KEY,
  label        TEXT NOT NULL,
  actor_name   TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  scopes_json  TEXT NOT NULL,                         -- e.g. ["hq:read","hq:write"]
  expires_at   TEXT,
  revoked_at   TEXT,
  last_used_at TEXT,
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_clients_active ON api_clients (revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS audit_log (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT NOT NULL UNIQUE,
  actor          TEXT NOT NULL,
  via            TEXT NOT NULL,                       -- mcp | rest | ui | cron | system
  action         TEXT NOT NULL,                       -- create | update | supersede | archive | approve | ack | resolve | revert | revoke
  entity_type    TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  before_json    TEXT,
  after_json     TEXT,
  reason         TEXT NOT NULL DEFAULT '',
  reverted_by_id TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity_type, entity_id, seq);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log (actor, seq);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
