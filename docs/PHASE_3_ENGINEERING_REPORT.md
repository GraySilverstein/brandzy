# Brandzy Phase 3 Engineering Report

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless` (base `main` untouched at `60e72ab`)  
**PR #1 (unmerged):** https://github.com/GraySilverstein/brandzy/pull/1  
**Target Wix Site:** `Brandzy` (`ac972c51-9426-4c61-a052-840eade9a4f9`)  
**Companion App ID:** `68624a4d-c464-40b4-a2de-ee0b67d2594f`  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Dashboard:** https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9  
**Deployment ID:** `c4b674c6-0a84-4ac4-83b9-9f8fde010756`  
**Code Store Revision:** `ca661fd38339dcf0a3360583baab968f1dceb371`  
**Talos Site (`7a09bc27-1cdd-466a-9023-85fdce243d3c`):** Untouched  

---

## 1. Completed Phase 3 Workflows

1. **SSRF-Safe Business Discovery & Business Profile CRUD**
   - `wix-app/src/lib/ssrf.ts` blocks non-http/https schemes, embedded credentials, localhost, metadata hosts, decimal/hex IPs, RFC1918, loopback, link-local, CGNAT, and IPv6 local addresses, with hop-by-hop redirect checks, 4s timeout, and 300KB cap.
   - `POST /api/discovery` fetches live brand HTML, extracts title, meta description, OpenGraph site name, headings, INR/USD/EUR pricing signals, social links, JSON-LD types, and privacy/compliance links, persists structured evidence in `BrandzyDiscoveryReports`, and syncs `BrandzyBusinessProfiles` for signed-in owners.
   - `GET/PUT /api/profile` adds tenant-scoped Business Profile management.
2. **90-Day Strategy Generator (`POST /api/strategy`)**
   - Reads live tenant profile, latest discovery report, products catalog, and open opportunities; enriches with Gemini when `GEMINI_API_KEY` is configured or creates an explicitly labeled deterministic draft.
3. **Sarvam AI Saaras Voice Pipeline (`src/lib/sarvam-voice.ts`, `POST /api/voice/transcribe`)**
   - Ports exact structural audio validation (WAV, WebM, Ogg, FLAC, M4A, MP3 magic bytes), strict validation order (`400 empty → 501 key unset → 415 container → 413 duration → 403 consent → Sarvam REST`), and automatic Indian language/code-switching detection (`language_code: "unknown"` by default).
4. **Shopify OAuth 2.0 Initiation (`src/lib/shopify-oauth.ts`, `GET /api/integrations/shopify/oauth`)**
   - 256-bit random state stored in `BrandzyIdempotencyKeys` (10-min TTL), callback HMAC verifier, scope enforcement (`read_products`, `read_orders`, `read_inventory`), fail-closed `503` without `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET`.
5. **Razorpay Checkout & Payment Verification (`src/lib/razorpay-billing.ts`, `/api/billing/checkout`, `/api/billing/verify`)**
   - Creates real Razorpay Orders via REST API (fail-closed `503` without secrets) and verifies `order_id|payment_id` HMAC-SHA256 signatures before activating `BrandzyBillingOrders`.
6. **Meta Graph v21.0 Publishing Adapter (`src/lib/meta-publishing.ts`, `/api/social/meta`)**
   - OAuth URL builder + publish eligibility checks enforcing **mandatory owner approval**, HTTPS media requirement for Instagram, and live token presence. Never simulates publication.
7. **Workspace Parity (`BrandzyProfilePanel.tsx`, 13-tab `WorkspaceApp.tsx`)**
   - Added live Business Profile editor, 90-day Strategy Generator, and consent-gated Sarvam voice transcription UI preserving Brandzy's obsidian glass design system.
8. **TypeScript Cleanliness**
   - Fixed `Member.contactDetails` typing and installed `@types/node`; `npx tsc --noEmit` now passes with **0 errors**.

---

## 2. Live Provider Integration Status (Verified `secretNames: []`)

An audit of Wix Secrets Manager on `ac972c51-9426-4c61-a052-840eade9a4f9` returned **0 configured secrets**. Missing keys required for live external execution:

| Provider | Missing Secrets | Current Behavior |
| --- | --- | --- |
| Gemini | `GEMINI_API_KEY` | Explicit `provider_unconfigured` (no fake output) |
| OpenRouter / Nemotron Critic | `OPENROUTER_API_KEY`, `NEMOTRON_ENABLED` | Explicit `provider_unconfigured` / `critic_disabled` |
| Shopify | `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_WEBHOOK_SECRET` | Fail-closed `503` |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Fail-closed `503` |
| Sarvam AI STT | `SARVAM_API_KEY` | Honest `501 voice_provider_unconfigured` |
| Meta Graph Publishing | `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN` | Fail-closed `503` + `403` if unapproved |
| External Cron Jobs | `BRANDZY_JOBS_SECRET` | Fail-closed `401` on `POST /api/jobs?action=run` |

---

## 3. Updated Matrix-Derived Parity Metrics

| Area | Phase 2 | Phase 3 | Basis |
| --- | ---: | ---: | --- |
| Backend capability parity | 44.3% | **50.0%** weighted (**75.0%** live routes) | 11 Complete, 22 Partial, 11 Missing (of 44 route files) |
| Data migration | 30.3% | **30.3%** | 23 live Brandzy Wix Data CMS collections (`BrandzyBusinessProfiles` now wired) |
| Frontend capability parity | 75.0% | **83.3%** | 10/12 core product modules live (13-tab Workspace incl. Profile/Strategy/Voice) |
| Authentication & security | 88.9% | **88.9%** | SSRF scheme bypass caught & fixed; live member login E2E awaits test password |
| Integrations | 45.5% | **54.5%** weighted | 2 Complete, 5 Partial (code live, awaiting secrets), 3 Ready-awaiting-secret, 1 Missing (Brevo) |
| Testing | 54.5% | **53.8%** (7/13 categories) | `tsc` PASS + 42/42 Vitest + build + live smoke/SSRF PASS; live creds/browser login pending |
| Production readiness | 42.0% | **45.0%** | Blocked on Business Elite upgrade (10M CMS items), payment method, Secrets Manager keys, external cron |

*(Percentages are strictly derived from real counts; nothing is inflated.)*

---

## 4. Remaining Incomplete Capabilities & Platform Limitations

- **11 Missing Route Files:** `affiliate`, `bi`, `decisions`, `memory`, `motion`, `platform`, `platform-governance`, `platform-operations`, `recommendations`, `research`, `uplift`.
- **Shopify Callback & Live Admin Sync:** OAuth initiation is live; `/api/integrations/shopify/callback` token exchange and Admin REST batch sync remain to be connected once `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` are supplied.
- **Brevo Transactional Email:** `email_send` job type registered; live Brevo REST adapter awaits `BREVO_API_KEY`.
- **Wix Platform Exception (`jobs.config`):** Official Wix docs confirm Wix-managed Headless Astro does **not** expose `jobs.config`. Recurring execution of `POST /api/jobs?action=run` still requires an **external HTTP cron caller**. Brandzy is therefore **NOT claimed as 100% Wix-only** for scheduled jobs.
- **CMS Quota:** Site remains on **Free** plan (1,000 items cap). Upgrade to **Business Elite ($159/mo)** before production scale.

---

## 5. Verification & Links

- Detailed test matrix: [PHASE_3_TEST_RESULTS.md](PHASE_3_TEST_RESULTS.md)
- Live site: https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com
- Dashboard: https://manage.wix.com/dashboard/ac972c51-9426-4c61-a052-840eade9a4f9
- PR #1 (unmerged): https://github.com/GraySilverstein/brandzy/pull/1
