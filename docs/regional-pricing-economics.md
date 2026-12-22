# Regional Pricing and Unit Economics

## Price books (migration 030)

`regional_price_books` is the catalogue for new sales. Plan identity is stable;
regional price is a row. Existing `subscriptions`, `billing_orders` and
`payment_transactions` are untouched: the seed only inserts when the
`(region, plan_key, version)` row is absent, so reruns and existing customers
are safe.

India has exactly four standard tiers + Enterprise custom:

- Marketing Starter ₹899, Business Brain Starter ₹1,999, Business Growth
  ₹4,999, Brandzy Intelligence ₹9,999, Enterprise custom.

International has exactly five standard tiers + Enterprise custom:

- Marketing Starter $19, Business Brain Starter $39, Marketing Premium $49,
  Business Growth $89, Brandzy Intelligence $179, Enterprise custom.

Marketing Premium exists ONLY in INTL. The code asserts these counts in
`server/tests/governance-operations-pricing.test.ts`. No INR↔USD conversion
exists: the region selects its own book.

## Dynamic pricing

`POST /api/pricing/regional/recommend` is deterministic: it loads the regional
book, checks campaigns, channels, AI actions, seats, brands and required
features, selects the least expensive qualifying standard plan, and falls back
to Enterprise custom with unmet requirements listed. The response includes a
transparent fit score (`fitScore` + `fitBreakdown`), cheaper alternatives with
the gap that disqualified them, and `pricedBy: deterministic_rules`. AI may
explain the recommendation (`pricingExplanationService`) but never sets prices.

## Entitlements

`server/src/services/regional-entitlements.service.ts` reads the subscriber's
regional book row and checks meter usage (`checkUsage`). Frontend checks are
never trusted; metered routes must call the backend. Concurrent callers are
bounded by SQLite transactions at the write site; reads report honestly.

## Billing integrity

- Razorpay: existing HMAC pipeline unchanged (see `razorpay-webhook.service`).
- Paddle: `paddle-webhook.verifier` (HMAC-SHA256 over raw bytes, timing-safe)
  + `paddle-webhook.service` (verify → associate via `custom_data.organization_id`
  or provider link → deduplicate on `provider_event_id` → persist → enqueue).
  Missing secret fails closed (503). Unknown events are acknowledged-and-ignored
  so the gateway stops retrying. `POST /api/webhooks/paddle` mirrors the
  Razorpay ordering; queue types `paddle_webhook` and `governance_freshness`
  are registered in `server/src/index.ts`.
- Brandzy stays source of truth for subscription status, tenant association, plan
  identity, regional price, entitlements, billing period and payment status.
  Billing country comes from validated records, never IP.

## Unit economics

- `cost_telemetry` records actual consumption only: feature, provider, model,
  input/output/cached tokens, cost minor units, currency, request id. No
  prompts, completions, PII or secrets. `ai-observability.service` records on
  every generation via `model-pricing.ts` provisional rates.
- `plan_cost_budgets` holds the provisional simulation inputs from the brief
  (INTL 5% + $0.50 Paddle fee is a modelling assumption to validate against the
  contract). Budgets are internal only: `GET /api/pricing/regional/*` never
  returns them, and the test asserts their absence.
- `GET /api/platform/operations/economics/summary` (permission
  `platform.security.read`) shows budgets + 30-day consumption with the
  methodology: `MRR = sum(active normalized)`; `COGS = AI + hosting + storage +
  integration + direct support + other direct servicing`; `Contribution =
  revenue - COGS - processing fees`; `Margin = Contribution / revenue × 100`.
  GST/sales tax collected on behalf of authorities is not revenue.

## Customer vs internal separation

- Public: `GET /api/pricing/regional/:region`, `POST /api/pricing/regional/recommend`,
  `GET /api/pricing/catalog`. No cost data.
- Internal: `/api/platform/operations/price-books/:region`,
  `/api/platform/operations/economics/summary`. Require `platform.security.read`.

## Known limitations

- Annual prices are null (no approved annual discount configured).
- Model rates are provisional until reconciled against invoices.
- Paddle live verification requires `PADDLE_WEBHOOK_SECRET`; without it the
  route correctly refuses with 503 (covered by test).
- Existing INR `starter/premium/enterprise/studio` rows remain for history;
  new sales should use the regional book.
