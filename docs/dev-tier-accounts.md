# Brandzy Development Tier Accounts (DEV ONLY)

> These credentials work **only** against a local development database seeded
> with `npx tsx server/scripts/seed-tier-accounts.ts`. The seeder refuses to
> run in production (`NODE_ENV=production`) and against hosted database URLs.
> There is no production backdoor: production has no such rows, and the
> automated test `tier-seeding-production-guard` proves refusal.

| Tier | Email | Password | Plan | AI credits | Video credits |
|---|---|---|---|---|---|
| Free | free@brandzy.dev | BrandzyDev123! | none | 0 | 0 |
| Starter | starter@brandzy.dev | BrandzyDev123! | starter | 200 | 0 |
| Pro | pro@brandzy.dev | BrandzyDev123! | premium | 2000 | 5 |
| Business | business@brandzy.dev | BrandzyDev123! | enterprise | 10000 | 20 |
| Enterprise | enterprise@brandzy.dev | BrandzyDev123! | enterprise | 10000 | 20 |

What each tier experiences:

- **Free**: paid features deny with `402 PAYMENT_REQUIRED` (e.g. recommendations,
  image generation). Billing status shows no active subscription. Reading the
  dashboard and public pages works.
- **Starter**: 3 active campaigns, 2 connected channels, no automated uplift,
  no Motion Studio video credits. AI budget caps unset (uncapped) until set.
- **Pro**: 5 video credits, higher campaign/channel limits, automated uplift
  where the plan enables it.
- **Business / Enterprise**: enterprise limits (20 video credits, 10k AI calls).
  Enterprise is the upgrade-path account in tests (starter → premium →
  enterprise through verified payments only).

Limits and warnings to try:

- Set a monthly cap at `PUT /api/media/budget` (owner/admin), then generate:
  spend past the cap returns `402 AI_BUDGET_EXCEEDED`; crossing `alertAtPct`
  writes an `ai_budget.alert` audit record.
- Exhaust AI calls by lowering… (credits are ledger-granted; exhaustion is
  enforced at `CreditService.consume` — a zero balance throws instead of
  generating).
- `GET /api/media/usage` shows per-feature/per-model/per-user accounting.
- Downgrades only happen through a verified payment; the ledger is append-only
  so history survives plan changes.

Speech allowance: voice transcription consumes `ai_call` credits (metered as
`media_transcription`) and additionally requires the `voice_processing`
consent — there is no separate speech pool. This is a documented limitation,
not a bug: see final phase report.
