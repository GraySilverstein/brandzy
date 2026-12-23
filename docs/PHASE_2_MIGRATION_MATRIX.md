# Brandzy Phase 2 Migration Matrix (Source-Verified)

- **Migrations:** 44 SQL files (`001_initial_schema.sql` … `044_email_events_provider_key.sql`)
- **SQLite Tables:** 121 unique `CREATE TABLE` (`affiliate_referrals` & `email_events` dropped & recreated → **119** non-dropped tables = 118 active domain tables + `_schema_migrations`)
- **Indexes / Triggers / Views:** 179 indexes · **7 immutability triggers** · **2 SQL views** (`products_all`, `commerce_orders_all`)
- **Express Surface:** **44 route files** / **301 Express endpoints** · **239** backend `.ts` files
- **Uploads / SSE / Jobs:** **4 multer files** · **1 SSE route** (`conversation.routes.ts`) · **14 `JobType`s** (10 handlers registered in `server/src/index.ts`)
- **Live Wix Data CMS Collections:** **23 Brandzy collections** (+ 12 Wix app collections)

## Route File Status Summary (Updated for Phase 3)

- **Complete:** 11 / 44 *(+3 in Phase 3: `discovery`, `strategy`, `voice`)*
- **Partial:** 22 / 44 *(Phase 3 moved `website` from Missing → Partial; added `/api/profile`, `/api/billing/checkout`, `/api/billing/verify`, `/api/integrations/shopify/oauth`, `/api/social/meta`)*
- **Missing:** 11 / 44
- **Weighted Backend Parity:** `(11 + 0.5 × 22) / 44` = **50.0%** (**75.0%** have live routes)

> See [PHASE_3_ENGINEERING_REPORT.md](PHASE_3_ENGINEERING_REPORT.md) and [PHASE_3_TEST_RESULTS.md](PHASE_3_TEST_RESULTS.md) for Phase 3 deployment (`c4b674c6-0a84-4ac4-83b9-9f8fde010756`), test results (`42/42` Vitest, `tsc` 0 errors), and live Wix Secrets Manager audit (`secretNames: []`).

## 1. All 44 Express Route Files

| Original File | Endpoints | Wix Implementation | Status | Data Mapping | Security | Tests | Remaining Work |
| --- | ---: | --- | --- | --- | --- | --- | --- |
| `affiliate.routes.ts` | 4 | `Unmigrated (Phase 3)` | **Missing** | BrandzyAffiliateReferrals (planned) | Member-scoped | None | Port affiliate referral tracking |
| `analytics.routes.ts` | 3 | `wix-app/src/pages/api/analytics.ts` | **Partial** | BrandzyAnalyticsObservations | Tenant-scoped aggregations | api-validation.test.ts | Live GA4/Meta ad-spend ingestion |
| `auth.routes.ts` | 16 | `Wix Members Ambient Auth + /api/organizations` | **Partial** | Wix Members + BrandzyMemberships | Wix Members OAuth cookie; org membership enforced server-side | authz.test.ts | Social OAuth providers & password reset custom emails |
| `bi.routes.ts` | 7 | `Unmigrated (Phase 4); profile wired at /api/profile` | **Missing** | BrandzyBusinessProfiles (wired via `/api/profile`) | Owner/admin | phase3-modules.test.ts | CSV BI upload & structured BI report endpoints |
| `billing.routes.ts` | 8 | `wix-app/src/pages/api/entitlements.ts`, `/api/billing/checkout`, `/api/billing/verify` | **Partial** | Wix Pricing Plans Orders + BrandzyBillingOrders | Authenticated member entitlement + HMAC verify | authz.test.ts, phase3-modules.test.ts | Live Razorpay test charge (requires secrets + payment setup) |
| `brain.routes.ts` | 9 | `wix-app/src/pages/api/intelligence.ts` | **Partial** | BrandzyConversations + BrandzyAiUsage | Tenant-scoped; Gemini/OpenRouter keys in Secrets Manager | ai-orchestrator.test.ts | Multi-turn tool-calling Business Brain |
| `brief.routes.ts` | 3 | `wix-app/src/pages/api/brief.ts` | **Complete** | BrandzyGrowthBriefs | Tenant-scoped; deterministic assembly | jobs.test.ts | AI narrative enrichment when GEMINI_API_KEY set |
| `campaign.routes.ts` | 13 | `wix-app/src/pages/api/campaigns.ts` | **Partial** | BrandzyCampaigns | Owner/admin gate on approval transitions | authz.test.ts | Full version diff & live social channel publishing |
| `commerce.routes.ts` | 8 | `wix-app/src/pages/api/products.ts (partial)` | **Partial** | BrandzyProducts + BrandzyOrders | Tenant-scoped | webhooks.test.ts | Live Shopify Admin API sync & OAuth |
| `conversation.routes.ts` | 10 | `wix-app/src/pages/api/conversations.ts` | **Partial** | BrandzyConversations | Tenant-scoped; SSE replaced with polling | api-validation.test.ts | Live streaming replaced permanently by polling (Wix limit) |
| `creative.routes.ts` | 4 | `wix-app/src/pages/api/creative.ts` | **Partial** | BrandzyCreativeAssets | Tenant-scoped; https-only URLs; OpenRouter opt-in | media-creative.test.ts | Multi-variant creative studio generation |
| `dashboard.routes.ts` | 2 | `wix-app/src/components/brandzy/WorkspaceApp.tsx` | **Complete** | Aggregates live Wix Data collections | Authenticated | smoke check | None |
| `decisions.routes.ts` | 5 | `Unmigrated (Phase 3)` | **Missing** | BrandzyOpportunities (planned) | Tenant-scoped | None | Port decision optimizer endpoints |
| `discovery.routes.ts` | 15 | `wix-app/src/pages/api/discovery.ts` + `src/lib/ssrf.ts` | **Complete** | BrandzyDiscoveryReports + BrandzyBusinessProfiles | SSRF-guarded live fetch; public POST (Zod); member GET tenant-scoped | phase3-modules.test.ts + live SSRF probes | Multi-step objective UI polish (`extractedSignals` chips) |
| `fx.routes.ts` | 2 | `wix-app/src/pages/api/fx.ts` | **Complete** | BrandzyFxRates | Public read; owner/admin update | api-validation.test.ts | Scheduled live FX feed sync |
| `governance.routes.ts` | 13 | `wix-app/src/pages/api/governance.ts` | **Partial** | BrandzyGovernanceRecords | Tenant-scoped; SHA-256 appendOnlyHash | ai-orchestrator.test.ts | Full Nemotron 8-tool critic execution loop |
| `integration.routes.ts` | 5 | `wix-app/src/pages/api/integrations.ts`, `/api/integrations/shopify/oauth`, `/api/social/meta` | **Partial** | BrandzyIntegrations + BrandzyIdempotencyKeys | Owner/admin gate; 256-bit state; tokens redacted; approval check | authz.test.ts, phase3-modules.test.ts | Shopify callback/sync & Meta App Review tokens |
| `intelligence.routes.ts` | 30 | `wix-app/src/pages/api/intelligence.ts` | **Partial** | BrandzyAiUsage + BrandzyCreditLedger | Authenticated; explicit unconfigured errors | ai-orchestrator.test.ts | 30 legacy sub-routes (canonical context, specialists, evaluations) |
| `jobs.routes.ts` | 3 | `wix-app/src/pages/api/jobs.ts` | **Complete** | BrandzyJobs | Auth GET/enqueue; secret header on action=run | jobs.test.ts | External cron trigger setup by owner |
| `media.routes.ts` | 4 | `wix-app/src/pages/api/media/upload-url.ts` | **Partial** | Wix Media Manager + BrandzyCreativeAssets | Auth required; MIME & size allowlist; elevated upload URL | media-creative.test.ts | Private signed download flow & cleanup job |
| `memory.routes.ts` | 6 | `Unmigrated (Phase 3)` | **Missing** | BrandzyBusinessProfiles.factsJson (planned) | Tenant-scoped | None | Port merchant memory CRUD |
| `monetization.routes.ts` | 5 | `wix-app/src/pages/api/monetization/plans.ts` | **Complete** | Wix Pricing Plans V3 | Public catalog read; live INR plans | smoke check | End-to-end paid checkout requires payment method |
| `motion.routes.ts` | 3 | `Unmigrated (Phase 3)` | **Missing** | N/A | Authenticated | None | Port motion spec generation |
| `onboarding.routes.ts` | 3 | `wix-app/src/pages/discovery.astro` | **Partial** | BrandzyDiscoveryReports + BrandzyOrganizations | Authenticated/public split | smoke check | 5-step wizard parity + payment gate |
| `opportunity.routes.ts` | 6 | `wix-app/src/pages/api/opportunities.ts` | **Complete** | BrandzyOpportunities | Tenant-scoped CRUD | jobs.test.ts | Automated action executors |
| `organization.routes.ts` | 3 | `wix-app/src/pages/api/organizations.ts` | **Complete** | BrandzyOrganizations + BrandzyMemberships | Authenticated; verified membership on switch | authz.test.ts | Team invite email flow |
| `platform-governance.routes.ts` | 19 | `Unmigrated (Phase 4)` | **Missing** | RegulatoryLibrary collections (planned) | Platform admin only | None | Port regulatory evidence admin |
| `platform-operations.routes.ts` | 16 | `Unmigrated (Phase 4)` | **Missing** | SystemAuditEvents (planned) | Platform admin only | None | Port platform ops console |
| `platform.routes.ts` | 11 | `Unmigrated (Phase 4)` | **Missing** | PlatformAdmins collection (planned) | Platform admin only | None | Port super-admin observability console |
| `pricing.routes.ts` | 8 | `wix-app/src/pages/api/pricing/regional/[region].ts` | **Partial** | BrandzyPricing + regional matrix | Public regional matrix | smoke check | Deterministic quote simulator & policy CRUD |
| `privacy.routes.ts` | 6 | `wix-app/src/pages/api/privacy.ts` | **Partial** | All tenant collections + dpdp_erasure job | Member/owner scoped export | authz.test.ts | Full cascading erasure verification |
| `product.routes.ts` | 6 | `wix-app/src/pages/api/products.ts` | **Partial** | BrandzyProducts | Tenant-scoped CRUD | api-validation.test.ts | CSV multer import migrated to Media Manager + csv_product_import job |
| `recommendations.routes.ts` | 10 | `Unmigrated (Phase 3)` | **Missing** | BrandzyOpportunities (partial) | Tenant-scoped | None | Port recommendation validation engine |
| `research.routes.ts` | 3 | `Unmigrated (Phase 3)` | **Missing** | ResearchEvidence (planned) | Tenant-scoped | None | Port web-research retrieval |
| `schedule.routes.ts` | 3 | `wix-app/src/pages/api/jobs.ts` | **Partial** | BrandzyCampaigns + BrandzyJobs | Owner/admin | jobs.test.ts | Calendar UI & external publishing |
| `settings.routes.ts` | 2 | `wix-app/src/pages/api/settings.ts` | **Complete** | BrandzyOrganizations.settingsJson | Owner/admin mutation gate | authz.test.ts | None |
| `setup.routes.ts` | 1 | `wix-app/src/pages/api/entitlements.ts` | **Partial** | Computed live | Authenticated | smoke check | Readiness checklist scoring |
| `sources.routes.ts` | 7 | `wix-app/src/pages/api/integrations.ts` | **Partial** | BrandzyIntegrations | Owner/admin | None | Multi-source connector sync |
| `strategy.routes.ts` | 4 | `wix-app/src/pages/api/strategy.ts` + `/api/brief` | **Complete** | BrandzyGrowthBriefs + BrandzyBusinessProfiles | Tenant-scoped; live context + optional Gemini | phase3-modules.test.ts | Live Gemini enrichment once `GEMINI_API_KEY` is configured |
| `telemetry.routes.ts` | 2 | `BrandzyAiUsage` | **Partial** | BrandzyAiUsage | Tenant-scoped | ai-orchestrator.test.ts | Platform-wide telemetry export |
| `uplift.routes.ts` | 5 | `Unmigrated (Phase 3)` | **Missing** | UpliftProposals (planned) | Tenant-scoped | None | Port uplift proposal lifecycle |
| `voice.routes.ts` | 1 | `wix-app/src/pages/api/voice/transcribe.ts` + `src/lib/sarvam-voice.ts` | **Complete** | BrandzyConversations | Authenticated; consent-gated; 400→501→415→413→403→Sarvam | phase3-modules.test.ts | Live Sarvam STT check once `SARVAM_API_KEY` is configured |
| `webhook.routes.ts` | 5 | `wix-app/src/pages/api/webhooks/*.ts` | **Partial** | BrandzyWebhookEvents + BrandzyBillingOrders | HMAC fail-closed; dedupe; shop-domain binding | webhooks.test.ts | Paddle & WooCommerce webhook adapters |
| `website.routes.ts` | 2 | `wix-app/src/lib/ssrf.ts` (wired into `/api/discovery`) | **Partial** | BrandzyBusinessProfiles + BrandzyDiscoveryReports | Strict SSRF & redirect validation | phase3-modules.test.ts + live probes | Optional standalone `/api/website` route if needed |

## 2. All 119 Non-Dropped SQLite Tables → Wix Data CMS

| Original Table | Target Wix Collection / Replacement | Status |
| --- | --- | --- |
| `IF` | Phase 3 Wix Data consolidation | Missing |
| `action_plans` | BrandzyOpportunities | Partial |
| `affiliate_referrals_new` | Phase 3 Wix Data consolidation | Missing |
| `affiliate_suppressions` | Phase 3 Wix Data consolidation | Missing |
| `ai_budgets` | BrandzyAiUsage / Phase 3 | Missing |
| `ai_generation_jobs` | BrandzyJobs | Complete |
| `analytics_observations` | BrandzyAnalyticsObservations | Partial |
| `audit_logs` | BrandzyGovernanceRecords | Partial |
| `background_jobs` | BrandzyJobs | Complete |
| `billing_orders` | BrandzyBillingOrders + Wix Pricing Plans | Partial |
| `billing_provider_links` | Phase 3 Wix Data consolidation | Missing |
| `brain_facts` | Phase 3 Wix Data consolidation | Missing |
| `brain_turns` | Phase 3 Wix Data consolidation | Missing |
| `business_facts` | BrandzyBusinessProfiles (`/api/profile`) | Partial |
| `business_profiles` | BrandzyBusinessProfiles (`/api/profile`) | Partial |
| `calendar_events` | BrandzyCampaigns | Partial |
| `campaign_plan_versions` | BrandzyCampaigns | Partial |
| `campaigns` | BrandzyCampaigns | Partial |
| `canonical_business_contexts` | BrandzyBusinessProfiles (`/api/profile`) | Partial |
| `commerce_orders` | BrandzyOrders | Partial |
| `connector_accounts` | BrandzyIntegrations | Partial |
| `connector_oauth_sessions` | Phase 3 Wix Data consolidation | Missing |
| `connector_oauth_states` | Phase 3 Wix Data consolidation | Missing |
| `connector_sync_runs` | Phase 3 Wix Data consolidation | Missing |
| `connector_sync_state` | Phase 3 Wix Data consolidation | Missing |
| `consent_records` | BrandzyGovernanceRecords | Partial |
| `conversation_messages` | BrandzyConversations | Complete |
| `conversations` | BrandzyConversations | Complete |
| `cost_telemetry` | Phase 3 Wix Data consolidation | Missing |
| `creative_asset_versions` | BrandzyCreativeAssets | Partial |
| `creative_assets` | BrandzyCreativeAssets | Partial |
| `credit_ledger` | BrandzyCreditLedger | Complete |
| `data_subject_requests` | BrandzyGovernanceRecords | Partial |
| `discovery_assessments` | BrandzyDiscoveryReports | Partial |
| `discovery_objective_progress` | BrandzyDiscoveryReports | Partial |
| `discovery_objectives` | BrandzyDiscoveryReports | Partial |
| `discovery_report_citations` | BrandzyDiscoveryReports | Partial |
| `discovery_reports` | BrandzyDiscoveryReports | Partial |
| `early_access_leads` | BrandzyLeads | Complete |
| `email_events_rebuild` | Wix Triggered / Brevo (Phase 3) | Missing |
| `email_verification_tokens` | Wix Triggered / Brevo (Phase 3) | Missing |
| `evidence_records` | BrandzyAiUsage / Phase 3 | Missing |
| `fx_rates` | BrandzyFxRates | Complete |
| `gateway_refunds` | BrandzyBillingOrders + Wix Pricing Plans | Partial |
| `governance_alerts` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_assessments` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_check_sources` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_checks` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_critic_items` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_critic_reconciliations` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_critic_runs` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_document_versions` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_documents` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_evidence_events` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_extracted_provisions` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_freshness_runs` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_provision_snapshots` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_provisions` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_retrieval_attempts` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_review_tasks` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_reviews` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_source_snapshots` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `governance_sources` | BrandzyGovernanceRecords (Phase 4 split) | Missing |
| `growth_briefs` | BrandzyGrowthBriefs | Complete |
| `idempotency_keys` | BrandzyIdempotencyKeys | Complete |
| `integrations` | BrandzyIntegrations | Partial |
| `intelligence_recommendations` | BrandzyAiUsage / Phase 3 | Missing |
| `intelligence_task_results` | BrandzyAiUsage / Phase 3 | Missing |
| `intelligence_traces` | BrandzyAiUsage / Phase 3 | Missing |
| `marketing_strategies` | BrandzyCampaigns | Partial |
| `memberships` | Wix Members + BrandzyMemberships | Complete |
| `merchant_memory` | Phase 3 Wix Data consolidation | Missing |
| `merchant_memory_events` | Phase 3 Wix Data consolidation | Missing |
| `metric_observations` | Phase 3 Wix Data consolidation | Missing |
| `opportunities` | BrandzyOpportunities | Partial |
| `opportunity_actions` | BrandzyOpportunities | Partial |
| `organization_settings` | BrandzyOrganizations | Consolidated |
| `organizations` | BrandzyOrganizations | Consolidated |
| `outcome_evaluations` | Phase 3 Wix Data consolidation | Missing |
| `paddle_webhook_events` | Phase 3 Wix Data consolidation | Missing |
| `password_reset_tokens` | Phase 3 Wix Data consolidation | Missing |
| `payment_transactions` | BrandzyBillingOrders + Wix Pricing Plans | Partial |
| `plan_cost_budgets` | Phase 3 Wix Data consolidation | Missing |
| `platform_admin_audit` | Phase 4 Platform Admin | Missing |
| `platform_admin_mfa` | Phase 4 Platform Admin | Missing |
| `platform_admin_mfa_challenges` | Phase 4 Platform Admin | Missing |
| `platform_admin_permissions` | Phase 4 Platform Admin | Missing |
| `platform_admins` | Phase 4 Platform Admin | Missing |
| `platform_events` | Phase 4 Platform Admin | Missing |
| `pricing_assessments` | Phase 3 Wix Data consolidation | Missing |
| `pricing_policies` | Phase 3 Wix Data consolidation | Missing |
| `pricing_quotes` | Phase 3 Wix Data consolidation | Missing |
| `product_import_jobs` | BrandzyJobs | Complete |
| `product_price_history` | BrandzyProducts | Partial |
| `product_variants` | BrandzyProducts | Partial |
| `products` | BrandzyProducts | Partial |
| `profile_history` | BrandzyBusinessProfiles (`/api/profile`) | Partial |
| `provider_orders` | BrandzyOrders | Partial |
| `provider_products` | Phase 3 Wix Data consolidation | Missing |
| `publishing_jobs` | BrandzyCampaigns | Partial |
| `rate_limit_counters` | Phase 3 Wix Data consolidation | Missing |
| `recommendation_outcomes` | Phase 3 Wix Data consolidation | Missing |
| `regional_price_books` | Phase 3 Wix Data consolidation | Missing |
| `research_runs` | Phase 3 Wix Data consolidation | Missing |
| `sessions` | Wix Members + BrandzyMemberships | Complete |
| `shopify_compliance_requests` | BrandzyIntegrations / Phase 3 | Partial |
| `shopify_oauth_states` | BrandzyIntegrations / Phase 3 | Partial |
| `shopify_webhook_subscriptions` | BrandzyIntegrations / Phase 3 | Partial |
| `social_accounts` | BrandzyIntegrations | Partial |
| `store_audits` | BrandzyDiscoveryReports | Partial |
| `subscriptions` | BrandzyBillingOrders + Wix Pricing Plans | Partial |
| `system_audit_events` | Phase 3 Wix Data consolidation | Missing |
| `terms_acceptances` | BrandzyGovernanceRecords | Partial |
| `uplift_proposals` | Phase 3 Wix Data consolidation | Missing |
| `user_context_corrections` | Phase 3 Wix Data consolidation | Missing |
| `user_language_preferences` | Phase 3 Wix Data consolidation | Missing |
| `users` | Wix Members + BrandzyMemberships | Complete |
| `webhook_events` | BrandzyWebhookEvents | Complete |
| `woocommerce_webhook_events` | Phase 3 Wix Data consolidation | Missing |

**Table Mapping Summary:** Complete: 14, Partial: 40, Consolidated: 2, Missing: 63, Unsupported: 0

## 3. SQLite Immutability Triggers (7) & Views (2)

| Migration | Object | Wix Alternative | Status |
| --- | --- | --- | --- |
| `018_governance_critic.sql` | Trigger `trg_governance_critic_items_no_update` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_events_no_update` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_events_no_delete` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_source_snapshots_no_update` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_source_snapshots_no_delete` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_provision_snapshots_no_update` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `029_governance_evidence_operations.sql` | Trigger `trg_governance_provision_snapshots_no_delete` | App-layer SHA-256 `appendOnlyHash` + no DELETE/UPDATE API routes | Unsupported (native trigger); mitigated in app layer |
| `034_provider_integrations.sql` | View `products_all` | Unified `BrandzyProducts` / `BrandzyOrders` collection with `source` field | Consolidated |
| `034_provider_integrations.sql` | View `commerce_orders_all` | Unified `BrandzyProducts` / `BrandzyOrders` collection with `source` field | Consolidated |

## 4. Background Job Types (14 in `JobType` Union; 10 Registered Handlers)

| Job Type | Legacy Handler | Wix Implementation | Status | Remaining Work |
| --- | --- | --- | --- | --- |
| `csv_product_import` | No (type only) | Registered in `jobs-engine.ts` | **Partial** | Needs CSV parser + Wix Media fetch |
| `shopify_sync` | Yes | Registered in `jobs-engine.ts` | **Partial** | Needs live Shopify Admin token |
| `shopify_webhook` | Yes | Inline in `/api/webhooks/shopify` + job handler | **Partial** | Live Shopify webhook test pending |
| `shopify_webhook_health` | Yes | Registered in `jobs-engine.ts` | **Partial** | Needs live Shopify Admin check |
| `razorpay_webhook` | Yes | Inline in `/api/webhooks/razorpay` + job handler | **Partial** | Live Razorpay test charge pending |
| `paddle_webhook` | Yes | Registered in `jobs-engine.ts` | **Partial** | Paddle HMAC adapter pending |
| `governance_freshness` | Yes | Implemented in `jobs-engine.ts` | **Complete** | External cron trigger |
| `scheduled_publication` | Yes | Implemented w/ approval gate in `jobs-engine.ts` | **Partial** | Social publishing adapter pending |
| `reasoning_scheduled_scan` | Yes | Implemented in `jobs-engine.ts` | **Complete** | External cron trigger |
| `store_audit` | No (type only) | Registered in `jobs-engine.ts` | **Partial** | Port storefront audit rules |
| `ai_generation` | No (type only) | Registered in `jobs-engine.ts` | **Partial** | Wire Gemini/OpenRouter async turn |
| `growth_brief` | Yes | Implemented in `jobs-engine.ts` | **Complete** | External cron trigger |
| `dpdp_erasure` | No (type only) | Implemented review queue in `jobs-engine.ts` | **Partial** | Automated cascade delete verification |
| `email_send` | Yes | Registered in `jobs-engine.ts` | **Partial** | Wire Brevo API key from Secrets Manager |

## 5. Multer Upload Modules (4) & SSE Route (1)

| Legacy File | Purpose | Wix Replacement | Status |
| --- | --- | --- | --- |
| `server/src/middleware/upload.ts` | Multipart upload middleware | `@wix/media` `files.generateFileUploadUrl` (`/api/media/upload-url`) | Partial (auth + MIME/size allowlist live) |
| `server/src/routes/product.routes.ts` | CSV product upload | Media Manager upload URL + `csv_product_import` job | Partial |
| `server/src/services/bi.service.ts` | Voice/CSV BI upload | Media Manager upload URL + consent check | Missing (Phase 3) |
| `server/src/services/sarvam.service.ts` | Audio upload for transcription | `src/lib/sarvam-voice.ts` + `/api/voice/transcribe` (structural magic-byte check) | Complete (awaiting `SARVAM_API_KEY` for live call) |
| `server/src/routes/conversation.routes.ts` | SSE streaming replies | Polling over `BrandzyConversations` (`/api/conversations`) | Unsupported (SSE); polling Complete |

## 6. Third-Party Integrations

| Provider | Credentials (Secrets Manager) | Wix Status | Notes |
| --- | --- | --- | --- |
| **Gemini** | `GEMINI_API_KEY`, `GEMINI_PRIMARY_MODEL` | Ready (code + tests) | Fetch-only adapter, 11s timeout, usage metered; awaiting live secret |
| **OpenRouter** | `OPENROUTER_API_KEY`, `OPENROUTER_CREATIVE_MODEL` | Ready (code + tests) | Creative copy drafting, explicit unconfigured error; awaiting live secret |
| **Nemotron Critic** | `OPENROUTER_API_KEY`, `NEMOTRON_ENABLED` | Ready (contract + tests) | Strict Zod `criticResponseSchema`, disabled unless opted in |
| **Shopify** | `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_WEBHOOK_SECRET` | Partial | OAuth init (`shopify-oauth.ts`), HMAC base64 webhook + dedupe live; callback/Admin sync & secrets pending |
| **Razorpay** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Partial | Orders REST init (`/api/billing/checkout`), verify (`/api/billing/verify`), webhook HMAC + dedupe + refund state live; secrets & test charge pending |
| **Wix Pricing Plans V3** | Native ambient auth | Complete (catalog) | 4 live INR plans; paid checkout requires owner payment setup |
| **Wix Members** | Native ambient auth | Complete (auth) | Login, signup, session gating, `BrandzyMemberships` RBAC |
| **Wix Media Manager** | Native elevated `@wix/media` | Partial | `generateFileUploadUrl` endpoint live; private download signing pending |
| **Brevo / Email** | `BREVO_API_KEY` | Missing (Phase 3) | Queued via `email_send` job type |
| **Sarvam Voice** | `SARVAM_API_KEY` | Partial | Saaras `saaras:v4` STT adapter + `/api/voice/transcribe` live (honest `501` without key); TTS & live call pending |
| **Social Publishing** | `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN` | Partial | Meta Graph `v21.0` OAuth init + approval/media eligibility guard (`/api/social/meta`) live; live publishing awaits tokens & App Review |
