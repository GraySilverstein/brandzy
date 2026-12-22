-- 017 Governance & Compliance foundation (India-first, evidence-backed).
-- Sources are jurisdiction-level and global (not tenant-scoped). Assessments,
-- business evidence and reviews are strictly tenant-scoped via organization_id.
-- No legal excerpts are seeded: provisions are only stored once retrieved and
-- verified from an official source. The engine must return insufficient-evidence
-- results until verified provisions exist. Never treat a regulation as verified
-- unless verification_status = 'verified' with a retrievable official source.

CREATE TABLE IF NOT EXISTS governance_sources (
  id TEXT PRIMARY KEY,
  jurisdiction TEXT NOT NULL DEFAULT 'IN',
  title TEXT NOT NULL,
  issuing_authority TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'legislation',
  official_source_url TEXT,
  document_identifier TEXT,
  publication_date TEXT,
  effective_date TEXT,
  amendment_date TEXT,
  version_label TEXT,
  version_status TEXT NOT NULL DEFAULT 'current',
  retrieval_date TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_retrieval',
  content_hash TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS governance_provisions (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES governance_sources(id) ON DELETE CASCADE,
  section_ref TEXT NOT NULL,
  clause_ref TEXT,
  excerpt TEXT,
  is_direct_quotation INTEGER NOT NULL DEFAULT 0,
  interpretation TEXT,
  page_ref TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  retrieved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(source_id, section_ref, clause_ref)
);
CREATE INDEX IF NOT EXISTS idx_governance_provisions_source ON governance_provisions(source_id);

CREATE TABLE IF NOT EXISTS governance_checks (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  applies_when_json TEXT NOT NULL DEFAULT '{}',
  evidence_required TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS governance_check_sources (
  check_key TEXT NOT NULL REFERENCES governance_checks(key) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES governance_sources(id) ON DELETE CASCADE,
  PRIMARY KEY (check_key, source_id)
);

CREATE TABLE IF NOT EXISTS governance_assessments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  check_key TEXT NOT NULL REFERENCES governance_checks(key),
  status TEXT NOT NULL DEFAULT 'not_assessed',
  applicability TEXT NOT NULL DEFAULT 'unknown',
  evidence_quality TEXT NOT NULL DEFAULT 'insufficient',
  business_activity_type TEXT NOT NULL DEFAULT 'campaign',
  business_activity_ref TEXT,
  business_evidence_json TEXT NOT NULL DEFAULT '{}',
  regulatory_evidence_json TEXT NOT NULL DEFAULT '[]',
  explanation TEXT NOT NULL DEFAULT '',
  recommended_action TEXT NOT NULL DEFAULT '',
  limitations TEXT NOT NULL DEFAULT '',
  source_version_snapshot_json TEXT NOT NULL DEFAULT '[]',
  superseded_by TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_governance_assessments_org ON governance_assessments(organization_id);
CREATE INDEX IF NOT EXISTS idx_governance_assessments_check ON governance_assessments(check_key);

CREATE TABLE IF NOT EXISTS governance_reviews (
  id TEXT PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES governance_assessments(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  reviewer_user_id TEXT,
  decision TEXT NOT NULL,
  previous_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_governance_reviews_assessment ON governance_reviews(assessment_id);
CREATE INDEX IF NOT EXISTS idx_governance_reviews_org ON governance_reviews(organization_id);

-- Initial regulatory coverage catalogue (metadata only — nothing verified yet).
-- official_source_url is intentionally NULL: the owner must retrieve each source
-- from its official publisher and mark it verified. Do not invent URLs or excerpts.
INSERT OR IGNORE INTO governance_sources (id, jurisdiction, title, issuing_authority, kind, verification_status, notes) VALUES
  ('in-cpa-2019', 'IN', 'Consumer Protection Act, 2019', 'Parliament of India', 'legislation', 'pending_retrieval', 'Requires owner retrieval from India Code / e-Gazette before any finding may cite it.'),
  ('in-ecommerce-rules-2020', 'IN', 'Consumer Protection (E-Commerce) Rules, 2020', 'Department of Consumer Affairs', 'legislation', 'pending_retrieval', 'Requires owner retrieval from official source before any finding may cite it.'),
  ('in-ccpa-misleading-ads-2022', 'IN', 'CCPA Guidelines for Prevention of Misleading Advertisements, 2022', 'Central Consumer Protection Authority', 'guidance', 'pending_retrieval', 'Requires owner retrieval from official source before any finding may cite it.'),
  ('in-dpdp-act-2023', 'IN', 'Digital Personal Data Protection Act, 2023', 'Parliament of India / MeitY', 'legislation', 'pending_retrieval', 'Act plus applicable rules, notifications and commencement provisions tracked separately once retrieved. Not legal advice.'),
  ('in-legal-metrology-2009', 'IN', 'Legal Metrology Act, 2009 and applicable rules', 'Department of Legal Metrology', 'legislation', 'pending_retrieval', 'Requires owner retrieval from official source before any finding may cite it.'),
  ('in-trai-commercial-comms', 'IN', 'Relevant TRAI regulations and directions for commercial communications', 'Telecom Regulatory Authority of India', 'legislation', 'pending_retrieval', 'Requires owner retrieval from official source before any finding may cite it.'),
  ('std-asci-guidelines', 'IN', 'ASCI advertising and influencer guidelines', 'Advertising Standards Council of India', 'industry_standard', 'pending_retrieval', 'Industry self-regulation — NOT government legislation. Never cite as a legal requirement.'),
  ('pol-meta-ads', 'GLOBAL', 'Meta advertising policies', 'Meta', 'platform_policy', 'pending_retrieval', 'Private platform policy — NOT government legislation.'),
  ('pol-google-ads', 'GLOBAL', 'Google advertising policies', 'Google', 'platform_policy', 'pending_retrieval', 'Private platform policy — NOT government legislation.');

INSERT OR IGNORE INTO governance_checks (key, title, category, description, applies_when_json, evidence_required) VALUES
  ('advertising-claims', 'Advertising claims & substantiation', 'advertising', 'Screens campaign or listing text for potentially misleading claims, unsupported guarantees and missing disclaimers.', '{"channels":["campaign","product_listing","advertisement"]}', 'Exact claim text; product or offer details supporting the claim; disclaimers shown.'),
  ('ecommerce-disclosures', 'E-commerce seller & price disclosures', 'ecommerce', 'Checks whether listings show relevant seller, business and pricing disclosures expected under the E-Commerce Rules.', '{"ecommerce":true}', 'Listing or storefront content; seller identity shown; price presentation.'),
  ('product-declarations', 'Packaged commodity declarations', 'legal_metrology', 'Checks for relevant Legal Metrology declarations and price information on packaged goods content.', '{"packagedGoods":true}', 'Packaging or listing content; declarations shown.'),
  ('data-protection', 'Privacy notice & consent practices', 'privacy', 'Reviews privacy notices, consent mechanisms, purposes of processing and marketing-related data use.', '{"collectsPersonalData":true}', 'Privacy notice text; consent flow; purposes stated; retention and rights information.'),
  ('commercial-comms', 'Commercial SMS & messaging consent', 'comms', 'Reviews consent and identification practices for commercial SMS and messaging campaigns.', '{"channel":"sms_or_messaging"}', 'Message text; sender identity; consent basis; opt-out mechanism.'),
  ('influencer-disclosure', 'Influencer & endorsement disclosures', 'advertising', 'Reviews endorsement content for advertising disclosure, separating ASCI guidance from government requirements.', '{"involvesEndorsement":true}', 'Endorsement content; disclosure shown; relationship to brand.');

-- Which sources each check may cite. A check can only produce a finding from
-- provisions actually stored against these sources, so an unreached source
-- yields an insufficient-evidence result rather than an invented citation.
INSERT OR IGNORE INTO governance_check_sources (check_key, source_id) VALUES
  ('advertising-claims', 'in-cpa-2019'),
  ('advertising-claims', 'in-ccpa-misleading-ads-2022'),
  ('advertising-claims', 'std-asci-guidelines'),
  ('ecommerce-disclosures', 'in-ecommerce-rules-2020'),
  ('ecommerce-disclosures', 'in-cpa-2019'),
  ('product-declarations', 'in-legal-metrology-2009'),
  ('data-protection', 'in-dpdp-act-2023'),
  ('commercial-comms', 'in-trai-commercial-comms'),
  ('commercial-comms', 'in-dpdp-act-2023'),
  ('influencer-disclosure', 'std-asci-guidelines'),
  ('influencer-disclosure', 'in-ccpa-misleading-ads-2022');
