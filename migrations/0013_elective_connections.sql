-- A credential identifies a host. Only the owner can bind an installed
-- Elective to it. Grants, leases and snapshots belong to the installation.
CREATE TABLE IF NOT EXISTS elective_connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  capabilities TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);

-- Revocation also covers disabled modules. Invalidate pending saves racing
-- the revoke, without disturbing unrelated settings.
CREATE TRIGGER IF NOT EXISTS revoke_elective_connection
AFTER DELETE ON elective_connections
BEGIN
  UPDATE electives SET state = json_remove(state, '$.connection'), revision = revision + 1
  WHERE json_extract(state, '$.connection.id') = OLD.id;
END;
