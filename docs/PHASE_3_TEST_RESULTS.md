# Brandzy Phase 3 Test Results (Verified)

**Date:** 2026-12-23 (UTC)  
**Branch:** `wix-headless`  
**Live URL:** https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com  
**Deployment ID:** `c4b674c6-0a84-4ac4-83b9-9f8fde010756`

---

## 1. Automated Unit & Module Integration Tests (Mock/Test-Double)

Command: `cd wix-app && npm test`  
Result: **4 test files passed (4) · 42 tests passed (42) · 0 failed** (`1.72s`)

| Test File | Passed | Coverage |
| --- | ---: | --- |
| `tests/authz.test.ts` | **6** | 401 unauth, auto-org provisioning, spoofed `X-Organization-Id` 403 block, verified membership switch, RBAC `requireRole`, `assertTenantRecord` 404, 24h org-scoped idempotency |
| `tests/webhooks.test.ts` | **7** | Razorpay fail-closed 503, invalid HMAC 401, capture→completed + dedupe, amount/currency mismatch blocked, full refund→refunded; Shopify shop-domain binding + dedupe, unknown shop ignored |
| `tests/jobs-ai-security.test.ts` | **9** | Exact 14 `JobType`s, `growth_brief` job execution, `scheduled_publication` approval gate + retry→`dead_letter`, `reasoning_scheduled_scan`, Gemini `provider_unconfigured`, Nemotron `critic_disabled`, Gemini usage + credit ledger debit, Zod `criticResponseSchema`, HTTPS-only asset URLs |
| `tests/phase3-modules.test.ts` | **20** | SSRF blocking across 12 unsafe targets (incl. `file:///etc/passwd`, `169.254.169.254`, `127.0.0.1`, RFC1918, CGNAT, `::1`, decimal IP, embedded creds), HTML/OpenGraph/JSON-LD extraction, redirect-to-metadata block, Sarvam structural WAV validation & exact 400→501→415→413→403→200 order, Shopify OAuth URL/HMAC/scopes, Razorpay fail-closed 503 + checkout HMAC, Meta OAuth + approval/media/token blockers |

> **Real bug caught & fixed during Phase 3 testing:** `normalizeAndValidateUrl("file:///etc/passwd")` originally prepended `https://` before checking non-http schemes. Fixed by explicitly rejecting any `^[a-z][a-z0-9+.-]*:` scheme other than `http://` or `https://` prior to normalization.

---

## 2. TypeScript, Production Build, Branding & Secret Checks

| Check | Command | Result |
| --- | --- | --- |
| TypeScript check | `cd wix-app && npx tsc --noEmit` | **PASS (0 errors)** — fixed `Member.contactDetails` typing and installed `@types/node` |
| Production build | `cd wix-app && npx astro build` | **PASS** (`Server built in 13.51s`, `.wix/build-metadata.json` generated) |
| Talos isolation | `rg -i talos wix-app/src wix-app/tests wix-app/astro.config.mjs` | **PASS (0 matches)** |
| Secret scan | `node scripts/scan-secrets.mjs` | **PASS — no committed key material matched** |

---

## 3. Production Smoke & Security Verification (Live Wix URL)

| Endpoint / Probe | Expected | Actual | Status |
| --- | --- | --- | --- |
| `GET /api/health` | `200`, `phase: "Phase 3"`, `cms: "ok"` | `200`, `collectionsProvisioned: 23`, `featureCount: 8`, `jobTypesCount: 14` | **PASS** |
| `GET /discovery` | `200` | `200` | **PASS** |
| `POST /api/discovery` (`http://169.254.169.254/latest/meta-data`) | `400 SSRF_BLOCKED` | `400 SSRF_BLOCKED` | **PASS** |
| `POST /api/discovery` (`http://127.0.0.1:4000`) | `400 SSRF_BLOCKED` | `400 SSRF_BLOCKED` | **PASS** |
| `POST /api/discovery` (`file:///etc/passwd`) | `400` or WAF `403` | `403` (blocked by Wix Edge WAF) | **PASS** |
| `GET /api/profile` (unauth) | `401` | `401` | **PASS** |
| `POST /api/strategy` (unauth) | `401` | `401` | **PASS** |
| `POST /api/voice/transcribe` (unauth) | `401` | `401` | **PASS** |
| `GET /api/integrations/shopify/oauth` (unauth) | `401` | `401` | **PASS** |
| `POST /api/billing/checkout` (unauth) | `401` | `401` | **PASS** |
| `POST /api/billing/verify` (unauth) | `401` | `401` | **PASS** |
| `GET /api/social/meta` & `POST /api/social/meta` (unauth) | `401` | `401` | **PASS** |

*(Phase 2 live smoke tests also verified all 9 public pages `200`, 15 Phase-2 protected GET endpoints `401`, `POST /api/media/upload-url` `401`, `POST /api/jobs?action=run` `401`, Razorpay/Shopify webhooks `503` fail-closed.)*

---

## 4. Tests NOT Run (Missing Live Credentials / Interactive Auth)

These are **explicitly unverified** and are NOT claimed as passing:

1. **Authenticated browser E2E (`signup → login → workspace → CRUD`)**: Requires an interactive test member password / Wix Members login session (remote headless browser cannot complete owner sign-in or store member passwords).
2. **Live Gemini / OpenRouter / Nemotron calls**: Wix Secrets Manager currently has **0 secrets configured** (`secretNames: []`).
3. **Live Shopify dev-store OAuth & sync**: `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_WEBHOOK_SECRET` unset.
4. **Live Razorpay test-mode checkout & capture**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` unset; no Wix payment method connected.
5. **Live Meta Graph publishing**: `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN` unset; requires Meta App Review permissions (`instagram_content_publish`, `pages_manage_posts`).
6. **Live Sarvam AI speech-to-text**: `SARVAM_API_KEY` unset.
7. **Live Wix Media PUT upload**: Verified endpoint auth (`401` unauth) and SDK integration; authenticated end-to-end binary PUT awaits member session.
