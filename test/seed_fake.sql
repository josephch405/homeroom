-- Synthetic fake seed data for local HQ development and E2E testing ONLY.
-- Contains ZERO real secrets, and ZERO personal data.

INSERT OR IGNORE INTO memories
  (id, path, key, category, title, content, salience, tags_json, source, confidence, expires_at, lifecycle, last_verified_at, approval_status, enforcement, priority, scope, overridable, created_by, updated_by, created_at, updated_at)
VALUES
  ('mem_fake_tone', 'profile/comms-tone', 'comms-tone', 'preference', 'Casual, concise replies',
   'Keep replies casual and concise.',
   'pinned', '["comms"]', 'seed_fake', 1.0, NULL, 'active', '2026-12-18T18:00:00.000Z', 'approved', 'soft_preference', 10, 'global', 1, 'seed', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z'),
  ('mem_fake_confirm', 'workflows/confirm-external', 'confirm-external', 'rule', 'Confirm before external or destructive actions',
   'No sends, deletes, purchases, deploys, or pushes to main without an explicit yes from the owner.',
   'pinned', '["safety"]', 'seed_fake', 1.0, NULL, 'active', '2026-12-18T18:00:00.000Z', 'approved', 'hard_guardrail', 5, 'global', 0, 'seed', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z');

INSERT OR IGNORE INTO projects
  (slug, name, summary, status, channel, repo_slug, repo_default_branch, local_paths_json, source_of_truth, last_known_sha, sha_checked_at, owner_client, updated_by, created_at, updated_at)
VALUES
  ('demo-robot', 'Demo Robot Sim', 'Synthetic local test project for HQ E2E.', 'active', 'demo',
   'example/demo-robot', 'main', '{"laptop":"~/demo-robot"}', 'example/demo-robot:PLAN.md',
   '1111111', '2026-12-18T18:00:00.000Z', 'claude', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z');

INSERT OR IGNORE INTO tasks
  (id, project_slug, title, details, due_at, timezone, owner, priority, status, recurrence_note, source, updated_by, created_at, updated_at)
VALUES
  ('tsk_fake_travel', NULL, 'Synthetic travel readiness check', 'Verify remote access before leaving the desktop unattended.',
   '2026-12-21', 'America/Los_Angeles', 'owner', 'high', 'open', '', 'seed_fake', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z');

-- Life areas for the Overview (README, "Life areas").
INSERT OR IGNORE INTO memories
  (id, path, key, category, title, content, salience, tags_json, source, confidence, expires_at, lifecycle, last_verified_at, approval_status, enforcement, priority, scope, overridable, created_by, updated_by, created_at, updated_at)
VALUES
  ('mem_fake_area_home', 'areas/home', NULL, 'fact', 'Home', 'The kitchen is nearly done.
Cabinets went in and the leak is fixed.', 'normal', '["progressing","decision:tsk_fake_travel"]', 'seed_fake', 1.0, '2099-01-01', 'active', '2026-12-18T18:00:00.000Z', 'approved', 'informational', 10, 'global', 1, 'seed', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z'),
  ('mem_fake_area_garden', 'areas/garden', NULL, 'fact', 'Garden', 'Resting until spring, as planned.
Beds cleared and covered.', 'normal', '["paused"]', 'seed_fake', 1.0, '2099-01-01', 'active', '2026-12-18T18:00:00.000Z', 'approved', 'informational', 20, 'global', 1, 'seed', 'seed', '2026-12-18T18:00:00.000Z', '2026-12-18T18:00:00.000Z'),
  ('mem_fake_area_choir', 'areas/choir', NULL, 'fact', 'Choir', 'Rehearsals were going well.', 'normal', '["on-track","private"]', 'seed_fake', 1.0, NULL, 'active', '2026-10-01T18:00:00.000Z', 'approved', 'informational', 30, 'global', 1, 'seed', 'seed', '2026-10-01T18:00:00.000Z', '2026-10-01T18:00:00.000Z');
