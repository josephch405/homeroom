-- projects.repo_slug remains the primary selector, including for older Workers and audit restores.
CREATE TABLE project_repos (
  project_slug TEXT NOT NULL REFERENCES projects(slug) ON DELETE CASCADE,
  repo_slug TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'component',
  description TEXT NOT NULL DEFAULT '',
  entrypoint TEXT NOT NULL DEFAULT '',
  repo_default_branch TEXT NOT NULL DEFAULT 'main',
  local_paths_json TEXT NOT NULL DEFAULT '{}',
  last_known_sha TEXT NOT NULL DEFAULT '',
  sha_checked_at TEXT,
  PRIMARY KEY (project_slug, repo_slug)
);

INSERT INTO project_repos (project_slug, repo_slug, repo_default_branch, local_paths_json, last_known_sha, sha_checked_at)
SELECT slug, repo_slug, repo_default_branch, local_paths_json, last_known_sha, sha_checked_at
FROM projects WHERE repo_slug <> '';

CREATE TRIGGER project_repo_insert AFTER INSERT ON projects WHEN NEW.repo_slug <> ''
BEGIN
  INSERT INTO project_repos (project_slug, repo_slug, repo_default_branch, local_paths_json, last_known_sha, sha_checked_at)
  VALUES (NEW.slug, NEW.repo_slug, NEW.repo_default_branch, NEW.local_paths_json, NEW.last_known_sha, NEW.sha_checked_at);
END;

CREATE TRIGGER project_repo_update AFTER UPDATE OF repo_slug, repo_default_branch, local_paths_json, last_known_sha, sha_checked_at ON projects
BEGIN
  -- Promoting a linked repo retains the former primary. Replacing or clearing it keeps legacy semantics.
  DELETE FROM project_repos WHERE project_slug = OLD.slug AND repo_slug = OLD.repo_slug
    AND NOT EXISTS (SELECT 1 FROM project_repos WHERE project_slug = NEW.slug AND repo_slug = NEW.repo_slug);
  INSERT INTO project_repos (project_slug, repo_slug, repo_default_branch, local_paths_json, last_known_sha, sha_checked_at)
  SELECT NEW.slug, NEW.repo_slug, NEW.repo_default_branch, NEW.local_paths_json, NEW.last_known_sha, NEW.sha_checked_at
  WHERE NEW.repo_slug <> ''
  ON CONFLICT(project_slug, repo_slug) DO UPDATE SET
    repo_default_branch = excluded.repo_default_branch, local_paths_json = excluded.local_paths_json,
    last_known_sha = excluded.last_known_sha, sha_checked_at = excluded.sha_checked_at;
END;

ALTER TABLE memories ADD COLUMN context_repo TEXT;
UPDATE memories SET context_repo = (SELECT repo_slug FROM projects WHERE slug = memories.project_slug)
WHERE context_kind IS NOT NULL AND project_slug IS NOT NULL;

-- Leave project_context unchanged for legacy callers and the context rollback script.
CREATE VIEW repo_context AS
SELECT c.*, COALESCE(m.context_repo, p.repo_slug, '') AS repo_slug, CASE WHEN COALESCE(m.context_repo, p.repo_slug, '') = '' AND p.repo_slug = ''
       THEN p.last_known_sha ELSE r.last_known_sha END AS repo_head
FROM project_context c JOIN memories m ON m.id = c.id
LEFT JOIN projects p ON p.slug = c.project_slug
LEFT JOIN project_repos r ON r.project_slug = c.project_slug AND r.repo_slug = COALESCE(m.context_repo, p.repo_slug);
