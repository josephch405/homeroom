-- HQ D1 migration 0005: Hierarchical Memories (path tree + cross-links) & Work Claims/Leases.
-- 1. Upgrades `memories` with hierarchical `path` (e.g. profile/style/comms-tone, people/alex/dates,
--    topics/games/favorites, workflows/safety/confirm) and bidirectional `memory_links`, backfilling
--    all existing flat memories losslessly and rebuilding FTS5 to index `path`.
-- 2. Adds `work_claims` with TTL leases for multi-agent coordination, brief visibility, and
--    write-time conflict enforcement across tasks, context items, artifacts, and projects.

ALTER TABLE memories ADD COLUMN path TEXT NOT NULL DEFAULT '';

UPDATE memories
SET path = (
  CASE category
    WHEN 'person' THEN 'people/'
    WHEN 'rule' THEN 'workflows/'
    WHEN 'routine' THEN 'workflows/'
    WHEN 'preference' THEN 'profile/'
    WHEN 'event' THEN 'events/'
    ELSE 'topics/'
  END || COALESCE(NULLIF(key, ''), lower(id))
)
WHERE path = '';

CREATE INDEX IF NOT EXISTS idx_memories_path ON memories (lifecycle, path);

DROP TRIGGER IF EXISTS memories_ai;
DROP TRIGGER IF EXISTS memories_ad;
DROP TRIGGER IF EXISTS memories_au;
DROP TABLE IF EXISTS memories_fts;

CREATE VIRTUAL TABLE memories_fts USING fts5(
  path,
  title,
  content,
  tags_json,
  category,
  key,
  content='memories',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, path, title, content, tags_json, category, key)
  VALUES (new.rowid, new.path, new.title, new.content, new.tags_json, new.category, COALESCE(new.key, ''));
END;

CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, path, title, content, tags_json, category, key)
  VALUES ('delete', old.rowid, old.path, old.title, old.content, old.tags_json, old.category, COALESCE(old.key, ''));
END;

CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, path, title, content, tags_json, category, key)
  VALUES ('delete', old.rowid, old.path, old.title, old.content, old.tags_json, old.category, COALESCE(old.key, ''));
  INSERT INTO memories_fts(rowid, path, title, content, tags_json, category, key)
  VALUES (new.rowid, new.path, new.title, new.content, new.tags_json, new.category, COALESCE(new.key, ''));
END;

INSERT INTO memories_fts(memories_fts) VALUES('rebuild');

CREATE TABLE IF NOT EXISTS memory_links (
  from_id    TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  to_id      TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  relation   TEXT NOT NULL DEFAULT 'related', -- related | parent_of | part_of | depends_on | contradicts | see_also
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, relation)
);
CREATE INDEX IF NOT EXISTS idx_memory_links_from ON memory_links (from_id);
CREATE INDEX IF NOT EXISTS idx_memory_links_to ON memory_links (to_id);

CREATE TABLE IF NOT EXISTS work_claims (
  id           TEXT PRIMARY KEY,
  target_type  TEXT NOT NULL,                 -- task | context | artifact | project | custom
  target_id    TEXT NOT NULL,
  project_slug TEXT REFERENCES projects (slug),
  title        TEXT NOT NULL,
  owner_actor  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active', -- active | completed | released | expired
  note         TEXT NOT NULL DEFAULT '',
  claimed_at   TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  released_at  TEXT,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_claims_target ON work_claims (target_type, target_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_work_claims_active ON work_claims (status, expires_at, project_slug);

-- Task workflow upgrades: native waiting_on + waiting_since (ctx_NZ6WWtYNhh6sC6KZ)
-- and snoozed_until separate from real due_at deadlines (ctx_lG54MGvJWcS6QAPy).
ALTER TABLE tasks ADD COLUMN waiting_on TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN waiting_since TEXT;
ALTER TABLE tasks ADD COLUMN snoozed_until TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_snoozed ON tasks (status, snoozed_until, due_at);

INSERT INTO meta (key, value) VALUES ('schema_version', '5')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
