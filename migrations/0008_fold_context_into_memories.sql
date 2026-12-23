-- HQ D1 migration 0008: fold project context (context_items) into the unified `memories` table.
--
-- After this, `memories` is the single store for durable notes: ordinary memories, standing rules
-- (0006), and per-project context (decisions, handoffs, facts, pointers, backlog). Context rows keep
-- their `ctx_...` ids, so existing claims, audit entries and message references stay valid.
--
-- Additive and reversible:
--   * `context_items` is left in place and untouched. The Worker stops writing to it.
--   * Mirror triggers copy any write that still lands on `context_items` (an older Worker version
--     during a deploy, or after a code rollback) into `memories`, so nothing is lost in either case.
--   * scripts/rollback-context-fold.sql copies newer context back into `context_items` if you ever
--     roll the Worker back for good.
--   * `context_items` is only dropped by a later migration, after the owner signs off.

-- 1. Context fields on memories (NULL / empty for ordinary memories).
ALTER TABLE memories ADD COLUMN project_slug TEXT;
ALTER TABLE memories ADD COLUMN context_kind TEXT;                    -- decision | handoff | fact | pointer | backlog
ALTER TABLE memories ADD COLUMN compact_summary TEXT NOT NULL DEFAULT '';
ALTER TABLE memories ADD COLUMN revision_sha TEXT NOT NULL DEFAULT '';
ALTER TABLE memories ADD COLUMN fresh_until TEXT;

CREATE INDEX IF NOT EXISTS idx_memories_context ON memories (context_kind, project_slug, lifecycle, updated_at);

-- 2. Two read views so every query states which kind of row it wants.
--    memory_notes:    ordinary memories and rules, with exactly the pre-0008 column set.
--    project_context: context rows, shaped exactly like the old context_items table.
CREATE VIEW IF NOT EXISTS memory_notes AS
  SELECT id, key, category, title, content, salience, tags_json, source, confidence, expires_at,
         lifecycle, superseded_by, last_verified_at, created_by, updated_by, created_at, updated_at,
         path, approval_status, enforcement, priority, scope, overridable
  FROM memories
  WHERE context_kind IS NULL;

CREATE VIEW IF NOT EXISTS project_context AS
  SELECT id, project_slug, context_kind AS kind, title, compact_summary, content AS body, source,
         revision_sha, fresh_until, lifecycle, superseded_by, tags_json,
         created_by, updated_by, created_at, updated_at
  FROM memories
  WHERE context_kind IS NOT NULL;

-- 3. Copy existing context. Tree path: projects/<slug>/<kind>/<id>, or context/<kind>/<id> when the
--    item is not tied to a project.
INSERT OR IGNORE INTO memories
  (id, key, category, title, content, salience, tags_json, source, confidence, expires_at,
   lifecycle, superseded_by, last_verified_at, created_by, updated_by, created_at, updated_at,
   path, approval_status, enforcement, priority, scope, overridable,
   project_slug, context_kind, compact_summary, revision_sha, fresh_until)
SELECT
  id, NULL, 'context', title, body, 'normal', tags_json, source, 1.0, NULL,
  lifecycle, superseded_by, updated_at, created_by, updated_by, created_at, updated_at,
  CASE WHEN project_slug IS NULL THEN 'context/' ELSE 'projects/' || substr(project_slug, 1, 48) || '/' END || kind || '/' || lower(id),
  'approved', 'informational', 100,
  CASE WHEN project_slug IS NULL THEN 'global' ELSE 'project:' || project_slug END, 1,
  project_slug, kind, compact_summary, revision_sha, fresh_until
FROM context_items;

-- 4. Mirror triggers: legacy inserts and updates on context_items keep flowing into memories.
CREATE TRIGGER IF NOT EXISTS context_items_fold_ai AFTER INSERT ON context_items BEGIN
  INSERT INTO memories
    (id, key, category, title, content, salience, tags_json, source, confidence, expires_at,
     lifecycle, superseded_by, last_verified_at, created_by, updated_by, created_at, updated_at,
     path, approval_status, enforcement, priority, scope, overridable,
     project_slug, context_kind, compact_summary, revision_sha, fresh_until)
  VALUES
    (new.id, NULL, 'context', new.title, new.body, 'normal', new.tags_json, new.source, 1.0, NULL,
     new.lifecycle, new.superseded_by, new.updated_at, new.created_by, new.updated_by, new.created_at, new.updated_at,
     CASE WHEN new.project_slug IS NULL THEN 'context/' ELSE 'projects/' || substr(new.project_slug, 1, 48) || '/' END || new.kind || '/' || lower(new.id),
     'approved', 'informational', 100,
     CASE WHEN new.project_slug IS NULL THEN 'global' ELSE 'project:' || new.project_slug END, 1,
     new.project_slug, new.kind, new.compact_summary, new.revision_sha, new.fresh_until)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title, content = excluded.content, tags_json = excluded.tags_json, source = excluded.source,
    lifecycle = excluded.lifecycle, superseded_by = excluded.superseded_by, last_verified_at = excluded.last_verified_at,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at, path = excluded.path, scope = excluded.scope,
    project_slug = excluded.project_slug, context_kind = excluded.context_kind,
    compact_summary = excluded.compact_summary, revision_sha = excluded.revision_sha, fresh_until = excluded.fresh_until
  WHERE memories.context_kind IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS context_items_fold_au AFTER UPDATE ON context_items BEGIN
  INSERT INTO memories
    (id, key, category, title, content, salience, tags_json, source, confidence, expires_at,
     lifecycle, superseded_by, last_verified_at, created_by, updated_by, created_at, updated_at,
     path, approval_status, enforcement, priority, scope, overridable,
     project_slug, context_kind, compact_summary, revision_sha, fresh_until)
  VALUES
    (new.id, NULL, 'context', new.title, new.body, 'normal', new.tags_json, new.source, 1.0, NULL,
     new.lifecycle, new.superseded_by, new.updated_at, new.created_by, new.updated_by, new.created_at, new.updated_at,
     CASE WHEN new.project_slug IS NULL THEN 'context/' ELSE 'projects/' || substr(new.project_slug, 1, 48) || '/' END || new.kind || '/' || lower(new.id),
     'approved', 'informational', 100,
     CASE WHEN new.project_slug IS NULL THEN 'global' ELSE 'project:' || new.project_slug END, 1,
     new.project_slug, new.kind, new.compact_summary, new.revision_sha, new.fresh_until)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title, content = excluded.content, tags_json = excluded.tags_json, source = excluded.source,
    lifecycle = excluded.lifecycle, superseded_by = excluded.superseded_by, last_verified_at = excluded.last_verified_at,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at, path = excluded.path, scope = excluded.scope,
    project_slug = excluded.project_slug, context_kind = excluded.context_kind,
    compact_summary = excluded.compact_summary, revision_sha = excluded.revision_sha, fresh_until = excluded.fresh_until
  WHERE memories.context_kind IS NOT NULL;
END;

-- Deliberately no DELETE mirror: clearing out the legacy table must never be able to remove live context.

INSERT INTO meta (key, value) VALUES ('schema_version', '8')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
