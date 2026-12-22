-- 025: Shared rate-limit counters.
--
-- The previous limiter kept its counters in a module-level `Map`. That is
-- correct for a single process and silently wrong for a deployment with more
-- than one: each instance would allow the full quota, so the effective limit
-- multiplied by the replica count.
--
-- Brandzy's only shared substrate is its SQLite database (file-backed, WAL). Every
-- instance that serves the same database therefore shares these counters, which
-- gives real cross-instance enforcement without introducing a new dependency
-- (Redis) that the current architecture does not run. The table is a cache of
-- expiring counters, not business data: rows are disposable by construction.

CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit_counters(window_start);
