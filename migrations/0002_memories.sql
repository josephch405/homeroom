-- HQ D1 migration 0002: Two-tier shared personal Memory layer (Core/Pinned + FTS5 Archival Recall).
-- Supports atomic personal facts, preferences, rules, people, routines, goals, and events
-- with optional stable key deduplication, salience ('pinned' surfaces in hq_brief),
-- optional expiration, clean superseding, and automatic FTS5 full-text indexing.

CREATE TABLE IF NOT EXISTS memories (
  id               TEXT PRIMARY KEY,
  key              TEXT UNIQUE,
  category         TEXT NOT NULL DEFAULT 'fact',      -- preference | rule | person | fact | routine | goal | event
  title            TEXT NOT NULL DEFAULT '',
  content          TEXT NOT NULL,
  salience         TEXT NOT NULL DEFAULT 'normal',    -- pinned | normal | low
  tags_json        TEXT NOT NULL DEFAULT '[]',
  source           TEXT NOT NULL DEFAULT '',
  confidence       REAL NOT NULL DEFAULT 1.0,
  expires_at       TEXT,
  lifecycle        TEXT NOT NULL DEFAULT 'active',    -- active | superseded | archived
  superseded_by    TEXT,
  last_verified_at TEXT NOT NULL,
  created_by       TEXT NOT NULL,
  updated_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memories_active ON memories (lifecycle, salience, category, updated_at);
CREATE INDEX IF NOT EXISTS idx_memories_expires ON memories (expires_at);

CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  title,
  content,
  tags_json,
  category,
  key,
  content='memories',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, title, content, tags_json, category, key)
  VALUES (new.rowid, new.title, new.content, new.tags_json, new.category, COALESCE(new.key, ''));
END;

CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, content, tags_json, category, key)
  VALUES ('delete', old.rowid, old.title, old.content, old.tags_json, old.category, COALESCE(old.key, ''));
END;

CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, content, tags_json, category, key)
  VALUES ('delete', old.rowid, old.title, old.content, old.tags_json, old.category, COALESCE(old.key, ''));
  INSERT INTO memories_fts(rowid, title, content, tags_json, category, key)
  VALUES (new.rowid, new.title, new.content, new.tags_json, new.category, COALESCE(new.key, ''));
END;

INSERT INTO meta (key, value) VALUES ('schema_version', '2')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
