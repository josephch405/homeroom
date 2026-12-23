-- Rollback helper for migration 0008 (project context folded into `memories`).
--
-- You only need this if you roll the Worker back to a version from before 0008 AND context was
-- written by the newer version in the meantime. It copies every context row from `memories` back
-- into the legacy `context_items` table, which the older code reads. Safe to run more than once.
--
--   npx wrangler d1 execute hq --remote --file scripts/rollback-context-fold.sql
--
-- Nothing is deleted. The mirror triggers from 0008 stay in place, so anything the older Worker then
-- inserts or updates in `context_items` keeps flowing into `memories` and is there when you roll forward
-- again. (Deletes are not mirrored.)

INSERT INTO context_items
  (id, project_slug, kind, title, compact_summary, body, source, revision_sha, fresh_until,
   lifecycle, superseded_by, tags_json, created_by, updated_by, created_at, updated_at)
SELECT id, project_slug, kind, title, compact_summary, body, source, revision_sha, fresh_until,
       lifecycle, superseded_by, tags_json, created_by, updated_by, created_at, updated_at
FROM project_context
WHERE true
ON CONFLICT(id) DO UPDATE SET
  project_slug = excluded.project_slug, kind = excluded.kind, title = excluded.title,
  compact_summary = excluded.compact_summary, body = excluded.body, source = excluded.source,
  revision_sha = excluded.revision_sha, fresh_until = excluded.fresh_until,
  lifecycle = excluded.lifecycle, superseded_by = excluded.superseded_by, tags_json = excluded.tags_json,
  updated_by = excluded.updated_by, updated_at = excluded.updated_at;
