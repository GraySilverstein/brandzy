# Brandzy Phase 2 Engineering Report

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (base `main` untouched at `60e72ab`)  
**Target Wix Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**Companion / OAuth App ID:** `68624a4d-c464-40b4-a2de-ee0b67d2594f`  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Live Deployment ID:** `dd684c63-5df9-4099-8233-b9356440fa29`  
**Wix Code Store Revision:** `1b7106b61fad0e777c4590c3de128e8d32e3c76d`  
**Talos Site (`7a09bc27-1cdd-466a-9023-85fdce243d3c`):** Untouched  

> [!IMPORTANT]
> **Superseded by Phase 3 (2026-12-23 UTC):** Phase 3 is now deployed live as deployment `c4b674c6-0a84-4ac4-83b9-9f8fde010756` (Code Store rev `ca661fd38339dcf0a3360583baab968f1dceb371`) with `tsc` 0 errors, `42/42` Vitest passing, SSRF-safe Business Discovery, Business Profile CRUD (`/api/profile`), 90-day Strategy Generator (`/api/strategy`), Sarvam STT (`/api/voice/transcribe`), Shopify OAuth init, Razorpay order init/verify, Meta publishing eligibility guards, and a 13-tab Workspace. Updated parity: Backend **50.0%** weighted (**75.0%** live routes), Data **30.3%**, Frontend **83.3%**, Auth/Security **88.9%**, Integrations **54.5%**, Testing **53.8%**, Production readiness **45.0%**. See [PHASE_3_ENGINEERING_REPORT.md](PHASE_3_ENGINEERING_REPORT.md) and [PHASE_3_TEST_RESULTS.md](PHASE_3_TEST_RESULTS.md).

---

## 1. Executive Summary

Phase 2 significantly advanced Brandzy's **Option A (100% Wix-managed Headless)** migration on Astro 7 + **React 19.3.1** without introducing any external backend server or database:

- Expanded live **Wix Data CMS** schema from 10 → **23 Brandzy collections** (covering memberships/RBAC, products, mirrored orders, creative assets, integrations, webhook deduplication, idempotency keys, billing orders, credit ledger, AI usage telemetry, analytics observations, opportunities, and FX rates).
- Replaced naive tenant scoping with **authoritative server-side RBAC (`authz.ts`)** backed by `BrandzyMemberships` — client-supplied `X-Organization-Id` headers are rejected with `403 CROSS_TENANT_FORBIDDEN` unless active membership is verified.
- Implemented **real multi-provider AI orchestration (`ai-orchestrator.ts`)** preserving Brandzy's Gemini, OpenRouter creative, and NVIDIA Nemotron Governance Critic contracts (strict Zod schema, 11s abort budget inside Wix's 14s ceiling, `BrandzyAiUsage` + `BrandzyCreditLedger` metering, zero fabricated/mock AI output).
- Replaced multer upload middleware with elevated **`@wix/media` `files.generateFileUploadUrl`** (`/api/media/upload-url`) enforcing auth, RBAC, MIME allowlist, 10 MB cap, and tenant metadata in `BrandzyCreativeAssets`.
- Replaced Phase 1 placeholder job names with all **14 exact `JobType` values** from `server/src/types/index.ts` in `jobs-engine.ts`, with retry/dead-letter transitions and owner-approval gates.
- Upgraded Razorpay and Shopify webhooks to **idempotent, fail-closed (`503` without secret), HMAC-verified handlers** with amount/currency mismatch checks, full refund transitions, and strict shop-domain tenant binding.
- Expanded the gated React 19 `WorkspaceApp` to **12 functional tabs** (Overview, Brain, Campaigns, Creative Studio, Products, Briefs, Analytics, Governance, Integrations, Billing & Privacy, Settings, Jobs).
- Added a repeatable **Vitest suite (`22/22` passing)** covering tenant isolation, RBAC, webhooks, idempotency, jobs lifecycle, AI orchestrator, Nemotron critic contract, and URL safety.
- Deployed live to Wix hosting, verified all **9 public pages (`200`)**, **15 protected GET endpoints (`401`)**, `POST /api/media/upload-url` (`401`), `POST /api/jobs?action=run` (`401`), fail-closed webhooks (`503`), and `scan-secrets.mjs` (**PASS**).

---

## 2. Original Application Capability Inventory (Source-Verified)

| Metric | Verified Count | Source |
| --- | ---: | --- |
| SQL migration files | **44** | `server/src/db/migrations/*.sql` |
| Unique `CREATE TABLE` statements | **121** | `affiliate_referrals` & `email_events` dropped+recreated |
| Non-dropped SQLite tables | **119** | 118 domain tables + `_schema_migrations` |
| Indexes | **179** | Across 44 migrations |
| Immutability triggers | **7** | `018_governance_critic.sql`, `029_governance_evidence_operations.sql` |
| SQL views | **2** | `products_all`, `commerce_orders_all` (`034_provider_integrations.sql`) |
| Express route files | **44** | `server/src/routes/*.routes.ts` |
| Express endpoints | **301** | `router.(get\|post\|put\|patch\|delete)` |
| Backend `.ts` files | **239** | `server/src/**/*.ts` |
| Multer-related upload modules | **4** | `middleware/upload.ts`, `product.routes.ts`, `bi.service.ts`, `sarvam.service.ts` |
| SSE streaming route | **1** | `conversation.routes.ts` |
| `JobType` union members | **14** | `server/src/types/index.ts` (10 handlers registered in `server/src/index.ts`) |
| Active `.env.example` keys | **123** | `.env.example` |

---

## 3. Completion Percentages (Derived Directly from Matrix)

Formula for weighted parity where noted: `(Complete + Consolidated + 0.5 × Partial) / Total`.

| Area | Raw Breakdown | Derived % | Notes |
| --- | --- | ---: | --- |
| **Backend capability parity** | 8 Complete, 23 Partial, 13 Missing (of 44 route files) | **44.3%** weighted (**70.5%** have live routes) | Full matrix in [PHASE_2_MIGRATION_MATRIX.md](PHASE_2_MIGRATION_MATRIX.md) |
| **Data migration** | 14 Complete, 2 Consolidated, 40 Partial, 63 Missing (of 119 tables) | **30.3%** weighted (**23 live CMS collections**) | Covers core operational domains; regulatory library & platform admin splits remain |
| **Frontend capability parity** | 9/12 core product modules live (Landing, CMS Features, Discovery, Pricing, Auth/Account, Workspace 12 tabs; excluding legacy `/platform` admin, 3D landing canvas, full wizard) | **75.0%** | Obsidian glass Brandzy identity preserved; zero Talos branding |
| **Authentication & security** | 8/9 controls fully verified in code/tests/live (members auth, RBAC, spoof guard, `assertTenantRecord`, idempotency, HMAC fail-closed, SHA-256 hash, HTTPS-only URLs; live logged-in member e2e pending credentials) | **88.9%** | `scan-secrets.mjs` PASS |
| **Integrations** | 2 Complete (Wix Pricing Plans catalog, Wix Members), 3 Partial (Wix Media, Shopify, Razorpay), 3 Ready-awaiting-secret (Gemini, OpenRouter, Nemotron), 3 Missing (Brevo, Sarvam, Social publishing) | **45.5%** weighted | No fake/mock fallbacks presented as live |
| **Testing** | 6/11 required categories automated & passing (build, unit, authz/tenant, validation, webhooks/idempotency, jobs/AI + live smoke) | **54.5%** | Missing: live authenticated member e2e, live payment charge, live AI key calls, live upload PUT, multi-viewport visual regression |
| **Production readiness** | Free plan tier (1,000 items), no payment provider connected, no live Secrets Manager keys, no external cron wired, 13 route files still missing | **42.0%** | Ready for staging/alpha review; **not** cutover-ready for production traffic |

---

## 4. Remaining Functionality (Phases 3–4)

- **13 Missing Route Files:** `affiliate.routes.ts`, `bi.routes.ts`, `decisions.routes.ts`, `memory.routes.ts`, `motion.routes.ts`, `platform.routes.ts`, `platform-governance.routes.ts`, `platform-operations.routes.ts`, `recommendations.routes.ts`, `research.routes.ts`, `uplift.routes.ts`, `voice.routes.ts`, `website.routes.ts`.
- **63 Missing SQLite Tables:** Primarily platform-admin observability, regulatory library provision/snapshot versioning, deep specialist intelligence traces, affiliate referrals, and email delivery telemetry.
- **External Provider Adapters:** Live Shopify Admin OAuth sync, Razorpay checkout order creation, Paddle/WooCommerce webhook verifiers, Brevo transactional emails, Sarvam audio transcription/TTS, and social publishing adapters.
- **CSV / Audio Uploads:** Wire `csv-parse` import job consuming Wix Media CSV URLs; port consent-gated audio upload/transcription flow (`bi.service.ts` / `sarvam.service.ts`).
- **Platform Admin Console:** Dedicated `/platform` console gated by `PlatformAdmins` collection (never tenant role).

---

## 5. Database Mapping & Wix Data Limitations

- **No SQL transactions / multi-table ACID guarantees:** Mitigated via idempotent keys (`BrandzyIdempotencyKeys`), webhook event deduplication (`BrandzyWebhookEvents`), and optimistic record versioning (`planVersion`, `version`).
- **No database triggers (7 legacy immutability triggers):** Mitigated with app-layer SHA-256 `appendOnlyHash` digests and absence of UPDATE/DELETE endpoints on audit/governance/credit ledger collections.
- **No SQL views (2 legacy views):** Consolidated `products_all` → `BrandzyProducts` and `commerce_orders_all` → `BrandzyOrders` with explicit `source` discriminator.
- **Quota:** Currently on **Free plan (1,000 items total; 512 KB max per item)**. Upgrading to **Business Elite ($159/mo)** lifts quota to **10,000,000 items / 100 GB**.

---

## 6. Security & Tenant-Isolation Findings

- **Resolved:** `X-Organization-Id` spoofing is strictly blocked by `resolveTenantContext()` querying `BrandzyMemberships`.
- **Resolved:** `assertTenantRecord()` prevents IDOR across campaigns, conversations, creative assets, opportunities, and jobs.
- **Resolved:** Campaign edits reset `approvalStatus` back to `pending_review` and increment `planVersion`.
- **Resolved:** Razorpay and Shopify webhooks fail closed (`503`) without secrets, verify HMAC using Web Crypto timing-safe comparison, dedupe retries, guard amount/currency mismatches, and ignore caller org headers.
- **Resolved:** Creative/media URLs reject non-HTTPS schemes (`http://`, `file://`, `javascript:`).
- **Residual Risk:** Rate limiting relies on Wix/Cloudflare edge protections (no app-layer distributed Redis limiter in Option A).

---

## 7. AI Orchestration Architecture

Implemented in `wix-app/src/lib/ai-orchestrator.ts` (Cloudflare Workers `fetch`-only, zero Node SDK bloat):
- **Gemini** (`GEMINI_API_KEY`, default `gemini-2.5-flash`): primary reasoning & Business Brain synthesis with 11s `AbortController` timeout.
- **OpenRouter** (`OPENROUTER_API_KEY`, default `qwen/qwen-2.5-72b-instruct`): creative copy generation.
- **NVIDIA Nemotron Critic** (`openrouter-nemotron`, `NEMOTRON_ENABLED=true`): independent governance critic enforcing strict Zod `criticResponseSchema` parsing and `assessment_id` matching.
- **Metering:** Every call (success or failure) writes to `BrandzyAiUsage`; successful calls debit `BrandzyCreditLedger` with SHA-256 `appendOnlyHash`.
- **Honesty rule:** Missing keys return explicit `provider_unconfigured` / `critic_disabled` — never fabricated output.

---

## 8. Test Results (Actual Runs)

- **Vitest (`cd wix-app && npm test`):** **3 test files passed / 22 tests passed (0 failed)** in `1.41s`:
  - `tests/authz.test.ts`: **6 passed**
  - `tests/webhooks.test.ts`: **7 passed**
  - `tests/jobs-ai-security.test.ts`: **9 passed**
- **Astro production build (`npx astro build`):** **PASS** (`Server built in 7.28s`).
- **Zero-Talos check (`rg -i talos wix-app/src wix-app/tests`):** **PASS (0 matches)**.
- **Secret scan (`node scripts/scan-secrets.mjs`):** **PASS — no committed key material matched**.
- **Live HTTP verification (`https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com`):**
  - `GET /api/health` → `200` (`cms: "ok"`, `collectionsProvisioned: 23`, `featureCount: 8`, `jobTypesCount: 14`)
  - `GET /api/fx` → `200` (`reference-default`)
  - 9 public pages (`/`, `/features`, `/features/business-discovery`, `/discovery`, `/plans`, `/workspace`, `/contact`, `/login`, `/account`) → **all `200`**
  - 15 protected GET API routes + `POST /api/media/upload-url` + `POST /api/jobs?action=run` → **all `401`**
  - `POST /api/webhooks/razorpay` & `POST /api/webhooks/shopify` (no secrets configured yet) → **both `503` (fail closed)**

---

## 9. Deployment & GitHub Delivery

- **Wix Site ID:** `ac972c51-9426-4c61-a052-840eade9a4f9` (preserved; no new site created)
- **Companion App ID:** `68624a4d-c464-40b4-a2de-ee0b67d2594f`
- **Deployment ID:** `dd684c63-5df9-4099-8233-b9356440fa29`
- **Code Store Revision:** `1b7106b61fad0e777c4590c3de128e8d32e3c76d`
- **Branch:** `wix-headless` (pushed to `origin/wix-headless`, `main` preserved untouched at `60e72ab`)
- **PR:** Open against `main` (not merged — awaits explicit authorization).

---

## 10. Explicit Statement: Is 100% Wix-Managed Infrastructure Achieved?

**Partially — with one explicit documented platform exception.**

- **Frontend, SSR, HTTP endpoints, database (Wix Data CMS), authentication (Wix Members), media storage (Wix Media Manager), subscriptions (Wix Pricing Plans V3), and secrets (Wix Secrets Manager)** run **100% on Wix-managed infrastructure** with zero external servers or databases.
- **Exception (confirmed in official Wix docs):** Wix-managed Headless Astro projects **do NOT expose `jobs.config` / Wix-managed cron scheduling**. Recurring execution of `POST /api/jobs?action=run` requires an **external lightweight HTTP cron caller** (e.g., GitHub Actions schedule, Cloudflare Cron, or cron-job.org) passing `x-brandzy-jobs-secret`. Therefore, **recurring job scheduling is NOT 100% Wix-managed** on Headless Astro.
