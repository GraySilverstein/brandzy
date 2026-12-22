-- 027: Business Discovery duplicate-request protection.
--
-- A double-clicked "Generate assessment" button, or a client retry after a
-- dropped response, used to produce two assessments and two AI generations for
-- one intention. `request_fingerprint` stores a salted hash of the caller scope
-- and the submitted answers, so a repeat inside a short window can return the
-- row that already exists.
--
-- Additive only: a nullable column plus an index. Rows created before this
-- migration simply carry no fingerprint and are never treated as duplicates.

ALTER TABLE discovery_assessments ADD COLUMN request_fingerprint TEXT;

CREATE INDEX IF NOT EXISTS idx_discovery_fingerprint
  ON discovery_assessments(request_fingerprint, created_at DESC);
