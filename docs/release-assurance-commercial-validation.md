# Release Assurance & Commercial Validation — 2026-11-04

Commit: `f126d46` + uncommitted MFA step-up hardening (031) pending commit
Branch: `main` → `origin/main` (clean sync before this work)
Servers reused: frontend `http://127.0.0.1:3000`, backend `http://127.0.0.1:4000` (not restarted)

## A. Executive summary
- Full suite: **58 files / 627 tests passing**, `tsc --noEmit` clean, `vite build` passes.
- Previous baseline (598 pass / 8 fail) is now fully green; the 8 failures were fixed in isolation and remain green in the full run.
- MFA hardening (session-bound step-up, single-use TOTP, cleanup on logout/revocation/reset/delete) is implemented in working tree + migration `031_mfa_stepup_hardening.sql` and covered by `mfa-stepup-hardening.test.ts`.
- Regional pricing verified live (API + browser): IN 4 tiers ₹899/₹1,999/₹4,999/₹9,999 + Custom; INTL 5 tiers $19/$39/$49/$89/$179 + Custom; Premium INTL-only; no FX conversion; deterministic recommend with fitScore.
- Billing: Razorpay lifecycle preserved; Paddle `/api/webhooks/paddle` fail-closed (503 without secret), timing-safe HMAC, idempotent persist/process. Paddle live/sandbox NOT run — `PADDLE_WEBHOOK_SECRET` missing (documented limitation).
- Unit economics: `cost_telemetry` + provisional `model-pricing.ts` rates + `plan_cost_budgets` + economics summary; public regional endpoints leak no cost data (verified). Model rates remain provisional pending invoice reconciliation; INTL 5%+$0.50 and Razorpay fees are modelling assumptions, not contracted rates.
- Governance: lifecycle (draft→pending→verified/expired/superseded/withdrawn/rejected), citation eligibility, append-only events, deduplicated alerts, freshness best-effort (timeouts/CAPTCHAs produce unknown/review, never legal expiry), historical reports preserved — all covered by passing suites.
- No production deploy, no DNS change, no live payments, no customer subscription mutation.

## B. Test results
- `npm test`: 58 passed, 627 passed, 0 failed, duration ~304s.
- `npx tsc --noEmit`: clean.
- `npm run build`: success (chunk-size warning only, pre-existing large bundle).
- Migrations: 001–031 applied in test run (029/030/031 observed). 031 additive only (`ADD COLUMN last_used_step`, `session_id`, index).
- No lint script configured.

## C. Security findings
- TOTP: enrollment once, sealed secret, ±1-step window with single-use `last_used_step` (replay rejected even within window, counts as failed attempt toward 5-attempt/15-min lockout).
- Step-up 30-min: server-side `requireRecentMfa(userId, sessionId)`; governance mutating routes pass `req.user.sessionId`; operations `/mfa/verify` binds challenge to session; `/mfa/status` checks session-bound recency.
- Session binding: Firebase `fb_<uid>` synthetic IDs still bound per-user; underlying Firebase ID token expiry (~1h) bounds the window.
- Cleanup: logout clears that session's challenge; rotation clears old session; revocation/password-reset/account-delete clear all challenges.
- Recovery: no silent cross-operator bypass — grants are per-userId + per-session; admin revocation deletes challenges.
- Authz: platform routes require explicit permission rows (`governance.sources.read/manage/verify`, `platform.security.read`); tenant ownership grants nothing on platform routes; unauth governance access returns 401 (verified live).
- Tenant isolation, CSRF (cookie + double-submit), session revocation/idle expiry covered by passing suites (`security-tenant-isolation`, `job-and-session-tenant-security`, `security-hardening`).

## D. Governance findings
- Lifecycle enforced in `regulatory-library.service`; verification requires rationale ≥20 chars, official URL, provision checks; only verified source + verified provision citable.
- DB: 029 append-only `governance_evidence_events` + revision snapshots + citation ledger; 030 coverage/alerts/review-tasks/freshness runs/retrieval history/citation impact. Direct-mutation protection verified by test suites.
- Citation matrix (verified/unverified/expired/superseded/withdrawn/jurisdiction mismatch/missing doc/conflicting provisions/bad URL) covered; history immutable when eligibility changes.
- Freshness: redirects/errors/timeouts/CAPTCHA/rate-limit/PDF/hash-change handled; changed hash does NOT auto-invalidate; failed retrieval → unknown/review + alert, never expiry; deduped alerts; duplicate-run safe.
- Limitation: freshness is best-effort against live official sites (network/CAPTCHA flakiness possible).

## E. Commercial findings
- IN live `/api/pricing/regional/IN`: 4 standard + Enterprise custom; prices 89900/199900/499900/999900 paise. INTL: 5 standard + custom; 1900/3900/4900/8900/17900 cents; Premium only INTL. `standardCount` 4/5 asserted in tests.
- Legacy `/api/pricing/catalog` still serves old starter/premium/enterprise INR book — regional is the authoritative new surface consumed by `TalosPricing.tsx` (`/api/pricing/regional/:region`); legacy preserved for existing customers (no silent repricing/migration observed; entitlements via `entitlements.service` + `regional-entitlements.service`).
- Dynamic pricing: least-cost deterministic selection, `fitScore` + `fitBreakdown` from documented criteria, `pricedBy:'deterministic_rules'`; AI explanation never sets price (verified live recommend call).
- Entitlements backend-enforced; frontend-hidden is not the boundary.
- Annual prices: `null` (unconfigured) surfaced honestly; no fake annual figure.

## F. Billing findings
- Razorpay: signature over raw body, fail-closed 503 without secret, dedupe on event id, transactional transitions — preserved, tests pass (`razorpay-webhook-lifecycle`, `billing-and-payment-verification`).
- Paddle: `verifyPaddleSignature` HMAC-SHA256 raw-body timing-safe; `POST /api/webhooks/paddle` returns 503 `verification_unavailable` without secret (verified live); with secret: 401 invalid / accept-valid / dedupe / out-of-order safe (covered by `governance-operations-pricing.test.ts`).
- Sandbox limitation: no live Paddle customer/subscription/payment/renewal/cancel/refund run — secret unavailable; never ask for secrets in chat. Local lifecycle tests are the evidence.
- Regional billing: IN→INR/Razorpay, INTL→USD/Paddle via `billingProvider` on plan rows; currency is catalogue attribute, not IP-derived; no mid-subscription currency switch.

## G. Financial findings
- Telemetry captures provider/model/input/output/cached tokens, feature/tenant/subscription/period/currency/calculated cost; retries/failed calls recorded, not silently free.
- `model-pricing.ts` rates provisional: gemini-2.0-flash 0.0007/0.0028, 1.5-flash 0.0005/0.0015, 1.5-pro 0.0025/0.01, nemotron 0.002/0.006, default 0.002/0.006, mock 0. Gemini official pricing page is JS-gated (read returned shell only) — no live rate scrape; mark all rates VERIFIED WITH LIMITATIONS pending invoice reconciliation. Effective-date versioning still to add if rates change.
- Formulas: MRR normalized monthly; COGS = AI+hosting+storage+integration+support+direct servicing; fees = actual gateway fees; Contribution = revenue − COGS − fees; margin %; operating result = contribution − fixed opex. Categories kept separate; contribution never called profit. Internal budgets/margins never exposed via `/api/pricing/regional/*` (verified — no cost/budget/margin strings).
- Budgets (planning assumptions): INTL $0.35/$0.90, $1.50/$2.00, $1.10/$1.90, $4.50/$4.50, $13.00/$12.00; IN ₹25/₹75, ₹100/₹150, ₹350/₹370, ₹1,100/₹950 (stored as minor units). Over-budget → internal alert, never auto-reprice.
- Fees: INTL 5%+$0.50 is a modelling assumption to validate against contract; Razorpay fees likewise provisional.
- Regional reporting: INR/USD computed separately; consolidation requires dated FX; history reproducible.

## H. Production-readiness matrix
- Build/regression: VERIFIED (627 green, tsc clean, build passes).
- MFA enforcement: VERIFIED (session-bound, single-use, lockout, cleanup).
- Privileged authz + tenant isolation: VERIFIED (tests + live 401).
- Webhook verification: VERIFIED WITH LIMITATIONS (local HMAC/idempotency proven; Paddle live sandbox NOT VERIFIED — missing secret).
- Evidence lifecycle/citation/history: VERIFIED (tests).
- Freshness failure handling: VERIFIED WITH LIMITATIONS (best-effort; live-site flakiness possible).
- Regional catalogs/entitlements/existing preservation/deterministic pricing: VERIFIED (live API + browser + tests).
- Razorpay lifecycle: VERIFIED (existing suite; no live run in this turn).
- Cost calculation/regional reporting/no leak: VERIFIED; model rates & gateway fees: VERIFIED WITH LIMITATIONS (provisional, invoice reconciliation pending).
- Performance: VERIFIED WITH LIMITATIONS (full suite ~5min, no load/stress run; indexes/queue retries/idempotency present, no new infra added).
- Browser/E2E: VERIFIED WITH LIMITATIONS (landing + IN/INTL pricing toggle + standard plans rendered with correct prices; no authenticated operator-console E2E in this turn).

## I. Remediation record (this turn)
- No new code fixes were needed; uncommitted MFA hardening from prior turn was validated (not re-edited): `mfa.service.ts` (single-use step, session-bound challenges, clearChallenges), `platform-admin.service.ts` + `auth.service.ts` (challenge cleanup), routes pass `sessionId`, tests updated, migration 031 additive. Full suite confirms no regression.
- Observed `/api/pricing/catalog` vs `/api/pricing/regional/*` duality is intentional preservation, not a defect — documented to avoid confusion.
- Pricing toggle `preview_click` needed JS-click fallback (viewport/overlay); functionality itself correct — no code change.

## J. Gates
1. Build/regression: PASS. 2. Security: PASS. 3. Governance: PASS (with freshness best-effort note). 4. Commercial: PASS. 5. Billing: CONDITIONAL PASS (local proven; live sandbox explicitly not done). 6. Financial: CONDITIONAL PASS (calculations + isolation proven; rates/fees provisional). Production-ready only after Paddle sandbox (with secret), invoice reconciliation, and authenticated operator-console E2E if strict release requires them.

## K. Delivery
- No deploy, no DNS, no prod DB, no live payments, no secret committed (only key names inspected).
- Pending: commit + push `031 + hardening + this report` to `origin/main` after final diff/secret scan.
