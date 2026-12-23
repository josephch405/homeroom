-- HQ D1 migration 0006: Unify Standing Rules into Hierarchical Memories (ctx_A4yhvO_vVvDDd5L6).
-- Phase 1 + Phase 2 additive migration:
-- 1. Adds governance & conflict-resolution metadata columns to `memories`:
--      approval_status ('approved' | 'proposed' | 'rejected')
--      enforcement     ('hard_guardrail' | 'soft_preference' | 'informational')
--      priority        (integer tie-breaker within scope; lower = higher precedence)
--      scope           ('global' | 'project:<slug>' | 'client:<name>' | 'channel:<name>')
--      overridable     (0 = locked hard guardrail, 1 = overridable)
-- 2. Defaults existing `category='rule'` nodes to approved hard_guardrails (overridable=0, scope='global')
--    and existing `category='preference'` nodes to approved soft_preferences.
-- 3. Copies any active/proposed `profile_rules` rows not already represented in `memories`, while keeping
--    `profile_rules` intact and read-only until Phase 3 (retired only after the owner verifies and approves).

ALTER TABLE memories ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE memories ADD COLUMN enforcement TEXT NOT NULL DEFAULT 'informational';
ALTER TABLE memories ADD COLUMN priority INTEGER NOT NULL DEFAULT 100;
ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'global';
ALTER TABLE memories ADD COLUMN overridable INTEGER NOT NULL DEFAULT 1;

UPDATE memories
SET approval_status = 'approved',
    enforcement = 'hard_guardrail',
    overridable = 0,
    scope = 'global'
WHERE category = 'rule';

UPDATE memories
SET approval_status = 'approved',
    enforcement = 'soft_preference',
    overridable = 1,
    scope = 'global'
WHERE category = 'preference';

INSERT OR IGNORE INTO memories (
  id, path, key, category, title, content, salience, tags_json, source, confidence,
  expires_at, lifecycle, superseded_by, last_verified_at,
  approval_status, enforcement, priority, scope, overridable,
  created_by, updated_by, created_at, updated_at
)
SELECT
  pr.id,
  CASE WHEN pr.category = 'preference' THEN 'profile/' ELSE 'workflows/' END || pr.slug,
  pr.slug,
  CASE WHEN pr.category = 'preference' THEN 'preference' ELSE 'rule' END,
  pr.title,
  pr.body,
  CASE WHEN pr.lifecycle = 'active' THEN 'pinned' ELSE 'normal' END,
  CASE
    WHEN pr.category IN ('safety', 'comms', 'device') THEN '["' || pr.category || '","migrated-rule"]'
    ELSE '["migrated-rule"]'
  END,
  pr.source,
  1.0,
  NULL,
  'active',
  pr.superseded_by,
  pr.updated_at,
  CASE WHEN pr.lifecycle = 'active' THEN 'approved' ELSE 'proposed' END,
  CASE WHEN pr.category = 'preference' THEN 'soft_preference' ELSE 'hard_guardrail' END,
  pr.priority,
  pr.scope,
  pr.overridable,
  pr.created_by,
  pr.updated_by,
  pr.created_at,
  pr.updated_at
FROM profile_rules pr
WHERE pr.lifecycle IN ('active', 'proposed')
  AND NOT EXISTS (
    SELECT 1 FROM memories m
    WHERE m.key = pr.slug
       OR m.path = ('workflows/' || pr.slug)
       OR m.path = ('profile/' || pr.slug)
  );

CREATE INDEX IF NOT EXISTS idx_memories_governance
  ON memories (lifecycle, approval_status, enforcement, scope, priority);

INSERT INTO memories_fts(memories_fts) VALUES('rebuild');

INSERT INTO meta (key, value) VALUES ('schema_version', '6')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
