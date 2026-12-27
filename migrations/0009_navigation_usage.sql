-- Aggregate navigation only. No event log, user identities, or URLs.
CREATE TABLE IF NOT EXISTS navigation_daily (
  day TEXT NOT NULL,
  section TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, section)
);
