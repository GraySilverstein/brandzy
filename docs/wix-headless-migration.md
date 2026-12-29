# Brandzy → Wix Headless Migration (Option A: 100% Wix-Only)

**Branch:** `wix-headless` (base `main` preserved at `60e72ab` — recoverable)  
**Target Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**OAuth Client / App ID:** `68624a4d-c464-40b4-a2de-ee0b67d2594f`  
**Live Host:** `https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com/`  
**Dashboard:** `https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9`  
**Plan Tier (Verified Dec 22, 2026):** `Free` (`premium: false`) — requires **Business Elite ($159/mo)** before production scale for **10,000,000 CMS items / 100 GB storage** (Free non-Studio cap is 1,000 items; Studio Free is 10,000 items).  
**Identity:** 100% Brandzy (zero Talos branding). The unrelated Wix site `Talos` (`7a09bc27-1cdd-466a-9023-85fdce243d3c`) was not touched.

---

## Verified Repository Baseline (`main` @ `60e72ab`)

| Metric | Repo Measured | Notes |
| --- | --- | --- |
| SQLite Migrations | **44 files** | `001_initial_schema.sql` … `044_email_events_provider_key.sql` |
| SQLite Tables | **121 unique `CREATE TABLE`** (**118 active**) | Consolidated into Wix Data CMS collections across phases |
| Route Files | **44 `*.routes.ts`** | Mounted in `server/src/app.ts` |
| Express Endpoints | **301** | `router.(get\|post\|put\|patch\|delete)` |
| Backend TS Files | **239** (under `server/src/`) | Services, adapters, engine, governance, connectors |
| Multer Upload Files | **4** | `middleware/upload.ts`, `bi.service.ts`, `sarvam.service.ts`, `product.routes.ts` |
| SSE Route | **1** | `conversation.routes.ts` → replaced with polling `/api/conversations` |
| Env Vars (`.env.example`) | **123** active assignments | Migrated to `astro.config.mjs` `env.schema` + Wix Secrets Manager (`@wix/secrets`) |
| Background Job Types | **9** | Managed via `BrandzyJobs` + authenticated `/api/jobs?action=run` HTTP trigger |

---

## Confirmed Platform Constraints (from Official Wix Docs)

1. **Scheduled Jobs (`jobs.config`)**: Official Wix docs confirm **Wix-managed Headless Astro projects do NOT support `jobs.config`** (that extension exists only on Editor/Studio Velo sites). Brandzy implements `/api/jobs?action=run` protected by `x-brandzy-jobs-secret` (`BRANDZY_JOBS_SECRET` in Wix Secrets Manager) for external cron invocation (5–60 min intervals).
2. **Backend Execution Timeout**: 14s budget per HTTP invocation — long operations are split into queued jobs in `BrandzyJobs`.
3. **No SQLite ACID Transactions / Triggers**: Replaced with idempotent writes, optimistic revision checks, and application-layer SHA-256 `appendOnlyHash` digests in `BrandzyGovernanceRecords`.
4. **No SSE Streaming**: `conversation.routes.ts` migrates to polling against `BrandzyConversations` via `/api/conversations`.
5. **CMS Quota**: Free non-Studio site is capped at **1,000 items** (512 KB/item max). Upgrade to **Business Elite** for **10M items / 100 GB**.
6. **File Uploads (Multer)**: Replace the 4 multer files with Wix Media Manager `generateFileUploadUrl` / optional `mediaUpload` capability policies (Phase 2).
7. **Stack**: Astro 7 + **React 19.3.1** + Tailwind v4 + `@wix/astro` + `@wix/astro-wix-hosting-adapter` + `@wix/data` + `@wix/members` + `@wix/pricing-plans` + `@wix/secrets` + `zod`.

---

## Phase 1 Live Deployment (Completed in `wix-app/`)

### Wix Apps Confirmed / Installed on Brandzy
- **Wix CMS (Data)** (`e593b0bd-b783-45b8-97c2-873d42aacaf4`) — Active
- **Wix Pricing Plans V3** (`1522827f-c56c-a5c9-2ac9-00f9e6ae12d3`) — Active (4 INR plans live: Discovery ₹0, Starter ₹899/mo, Premium ₹2,999/mo, Enterprise ₹7,999/mo)
- **Wix Members Area** (`14cc59bc-f0b7-15b8-e1c7-89ce41d0e0c9`) — **Installed**
- **Wix Payments** (`14bca956-e09f-f4d6-14d7-466cb3f09103`) — Active (owner must connect payment method in dashboard)
- **Wix Invoices V2** (`13ee94c1-b635-8505-3391-97919052c16f`) — Active
- **Promote SEO** (`1480c568-5cbd-9392-5604-1148f5faffa0`) — Active

### Phase-1 Wix Data CMS Collections Created (10)
| Collection ID | Read Policy | Write Policy | Consolidates Legacy SQLite Domains |
| --- | --- | --- | --- |
| `BrandzyPlatformFeatures` | `ANYONE` | `ADMIN` | Product catalog/showcase & SEO item pages (8 live items seeded) |
| `BrandzyOrganizations` | `ADMIN` | `ADMIN` | `organizations`, `organization_settings`, `memberships`, `subscriptions` |
| `BrandzyBusinessProfiles` | `ADMIN` | `ADMIN` | `business_profiles`, `business_facts`, `profile_history`, `canonical_business_contexts` |
| `BrandzyCampaigns` | `ADMIN` | `ADMIN` | `campaigns`, `campaign_plan_versions`, `marketing_strategies`, `calendar_events`, `publishing_jobs` |
| `BrandzyDiscoveryReports` | `ADMIN` | `ADMIN` | Discovery tables (migrations `026`–`028`), `store_audits` |
| `BrandzyGrowthBriefs` | `ADMIN` | `ADMIN` | `growth_briefs` (`040`), `intelligence_recommendations`, `uplift_proposals` |
| `BrandzyGovernanceRecords` | `ADMIN` | `ADMIN` | `audit_logs`, `consent_records`, `data_subject_requests`, `terms_acceptances`, governance (`017`, `018`, `029`, `030`) |
| `BrandzyConversations` | `ADMIN` | `ADMIN` | `conversations`, `conversation_messages`, Brain state (`032`, `033`) |
| `BrandzyJobs` | `ADMIN` | `ADMIN` | `background_jobs`, `product_import_jobs`, `ai_generation_jobs` (`036`) |
| `BrandzyLeads` | `ADMIN` | `ADMIN` | `early_access_leads` |

### Phase-1 HTTP Endpoints (`wix-app/src/pages/api/`)
- `GET /api/health` — Live Wix Data health check + Option A metadata
- `GET /api/monetization/plans` — Live Wix Pricing Plans V3 + INR/USD dual-currency matrix
- `GET /api/pricing/regional/[region]` — `IN` / `INTL` regional plan definitions
- `GET, POST /api/discovery` — Deterministic Business Discovery scoring → `BrandzyDiscoveryReports`
- `GET, POST, PATCH /api/campaigns` — Tenant-scoped campaign CRUD + owner approval gates
- `GET, POST /api/brief` — Deterministic Growth Brief assembler
- `GET, POST /api/governance` — Compliance records with SHA-256 `appendOnlyHash`
- `GET, POST /api/conversations` — Polling-based Business Brain threads
- `GET, POST /api/jobs` — 9 job types queue + `BRANDZY_JOBS_SECRET` HTTP cron runner
- `POST /api/leads` — Validated lead intake → `BrandzyLeads`
- `POST /api/webhooks/razorpay` — Web Crypto HMAC-SHA256 webhook receiver
- `POST /api/webhooks/shopify` — Web Crypto HMAC-SHA256 base64 webhook receiver

---

## Remaining Phases (Roadmap for Full 301-Endpoint Parity)

- **Phase 2 — Commerce, Connectors & Media Uploads**: Port Shopify/Razorpay/WooCommerce/Paddle adapters, `products`/`product_variants`/`product_price_history`, `commerce_orders`, `fx_rates`, and replace the 4 multer files with Wix Media Manager `generateFileUploadUrl` policies.
- **Phase 3 — Intelligence Engine & AI Budget Controls**: Port `canonical-context`, `evidence-ledger`, `decision-optimizer`, `pricing-calculator`, `gemini` integration (via `GEMINI_API_KEY` secret in Wix Secrets Manager), and chunked async execution across `BrandzyJobs`.
- **Phase 4 — Platform Admin Console & Privacy DSRs**: Port `platform_admins` role gating, rate-limit counters (CMS-backed or edge KV), privacy export/erasure jobs, and email delivery telemetry (`@getbrevo/brevo` via Secrets Manager).
- **Phase 5 — Owner Cutover**: Upgrade Wix plan to **Business Elite**, connect payment methods + custom domain (`brandzy.ai`), configure secrets (`BRANDZY_JOBS_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SHOPIFY_WEBHOOK_SECRET`, `GEMINI_API_KEY`), and attach external cron to `POST /api/jobs?action=run`.
