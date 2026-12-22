-- 032: Language preferences and the Business Brain's persistent memory.
--
-- Additive only. Nothing here rewrites existing rows:
--   * language preferences are a new per-user table (Marketing-only customers
--     get them too — the setting is platform-wide, not Business-Brain-only);
--   * brain facts keep every claim with its evidence class and never overwrite
--     history: a correction marks the old row superseded instead of deleting it;
--   * brain turns keep the conversation so the Brain can avoid re-asking what it
--     already knows, and so language switches do not lose context.

CREATE TABLE IF NOT EXISTS user_language_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Every language the user says they are comfortable using.
  languages_json TEXT NOT NULL DEFAULT '["en"]',
  -- Default language for conversation, voice and generated reports can differ.
  conversation_language TEXT NOT NULL DEFAULT 'en',
  voice_language TEXT,
  report_language TEXT NOT NULL DEFAULT 'en',
  -- Mixed-language input (code-switching) is allowed unless the user opts out.
  mixed_language_input INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Owner-stated and AI-hypothesised business facts, classified by provenance.
-- `evidence_class` is the contract: an ai_hypothesis row can never be read as a
-- verified fact, and a business_provided row is never presented as verified by
-- an independent source.
CREATE TABLE IF NOT EXISTS brain_facts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  domain TEXT NOT NULL CHECK(domain IN ('identity','strategy','financial','marketing','operations','market','decision')),
  fact_key TEXT NOT NULL,
  value TEXT NOT NULL,
  evidence_class TEXT NOT NULL CHECK(evidence_class IN ('business_provided','connected_data','verified_external','ai_hypothesis','unknown')),
  provenance TEXT,
  confidence TEXT NOT NULL DEFAULT 'stated' CHECK(confidence IN ('stated','measured','inferred','unknown')),
  superseded_by TEXT,
  superseded_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_brain_facts_org ON brain_facts(organization_id, domain, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_brain_facts_active ON brain_facts(organization_id, fact_key) WHERE superseded_by IS NULL;

-- Conversation continuity. Append-only: the Brain reads the most recent turns to
-- avoid repeating questions and to keep context across language changes.
CREATE TABLE IF NOT EXISTS brain_turns (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  language TEXT NOT NULL DEFAULT 'en',
  intent TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  facts_json TEXT NOT NULL DEFAULT '[]',
  next_question TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_brain_turns_org ON brain_turns(organization_id, created_at DESC);
