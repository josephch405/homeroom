-- Only an owner install creates a row. A fresh installation id invalidates old
-- handles, including in-flight callbacks and clients with cached tool lists.
CREATE TABLE IF NOT EXISTS electives (
  id TEXT PRIMARY KEY,
  installation TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  settings TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}'
);
