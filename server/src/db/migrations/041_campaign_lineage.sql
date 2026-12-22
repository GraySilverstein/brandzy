-- 041: Recommendation → campaign lineage (informational, never a hard gate).
--
-- These columns record where a draft came from: the approved recommendation,
-- the opportunity it serves, and the Growth Brief version current at draft
-- time. All nullable (existing campaigns predate lineage), no foreign keys
-- (recommendations can be archived without breaking campaign rows), no
-- behavior change to the approval pipeline: a lined draft is still a draft.
ALTER TABLE campaigns ADD COLUMN source_recommendation_id TEXT;
ALTER TABLE campaigns ADD COLUMN source_opportunity_id TEXT;
ALTER TABLE campaigns ADD COLUMN brief_version INTEGER;
