-- One row per artifact. HTML and JSON payloads stay in KV. Old KV metadata
-- remains readable until each slug is published through the new Worker.
CREATE TABLE artifact_catalog (
  slug TEXT PRIMARY KEY NOT NULL,
  meta_json TEXT NOT NULL CHECK (json_valid(meta_json) AND json_extract(meta_json, '$.slug') IS slug)
);
