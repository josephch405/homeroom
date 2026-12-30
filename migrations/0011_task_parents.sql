-- A task can sit under one parent task. One level only, checked in the service layer.
-- The new 'backlog' status needs no change here: status is plain text.
ALTER TABLE tasks ADD COLUMN parent_id TEXT;
