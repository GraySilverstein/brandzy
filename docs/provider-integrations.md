# Provider integrations — implementation and acceptance record

This document is the audit of what the **landing page advertises** and what the
product actually does. The scope is exactly the existing landing-page cards; no
integration was added because it might be useful.

## 1. Landing-page scope (audited from the components)

### “Channels & Ecosystem” grid — `src/components/TalosClients.tsx`

| Card | Exact promise |
|---|---|
| Shopify | “Connect product, inventory, and sales data to inform marketing decisions.” |
| Instagram | “Coordinate social content and supported publishing workflows.” |
| Meta Ads | “Understand advertising performance and identify relevant campaign opportunities.” |
| Klaviyo | “Align email and SMS marketing with relevant audiences and products.” |
| Google Ads | “Evaluate search advertising against acquisition goals.” |
| TikTok | “Align short-form content with products and audience.” |
| WooCommerce | “Bring supported store data into the shared business context.” |
| Telemetry | “Monitor real application reliability, usage, and verified outcomes.” |

### Feature cards — `TalosFeaturesOverview.tsx`, `TalosProductFeatures.tsx`

| Card | Promise |
|---|---|
| Business Intelligence | Business context, products, customers and opportunities from connected information. |
| Marketing Intelligence | Strategies, campaign concepts, creative execution around objectives, with owner control. |
| Performance Intelligence | Campaign outcomes, trends and opportunities from performance data. |
| Governance & Compliance | Assess activities against applicable Indian regulations with traceable evidence. |

The scope is these twelve items. Tally, Zoho, HubSpot, Stripe-as-connector and
any other platform are **not** advertised and were not added.

## 2. Architecture

All provider work reuses the existing multi-source layer:

```
provider API ──► connector (read-only) ──► ConnectorService
                                            ├─ AES-256-GCM sealed credentials
                                            ├─ tenant-scoped accounts
                                            ├─ idempotent sync runs
                                            ├─ metric_observations (measured values)
                                            ├─ evidence_records (provenance + freshness)
                                            └─ connector_sync_state (cursors/failures)
                                                        │
                                             canonical context
                                                        │
                                               Business Brain
```

- Connectors never persist directly; `ConnectorService` owns sealing, tenant
  scoping, audit, evidence and failure isolation.
- Normalized metrics carry `connector_id`, window, unit and reliability, so the
  Brain can distinguish measured business data from AI hypotheses.
- A sync either returns data actually read or throws a typed
  `ConnectorNotConfigured` / `ConnectorAuth` / `ConnectorRateLimit` error. No
  connector returns sample data.
- Provider credentials are never returned to the browser. OAuth callbacks return
  a single-use, tenant-bound ticket instead of a token.

Migration `server/src/db/migrations/034_provider_integrations.sql` adds OAuth
state/session tables, refresh-token storage, provider-neutral product/order
mirrors (`provider_products`, `provider_orders`), unified read views
(`products_all`, `commerce_orders_all`) and the WooCommerce webhook ledger. It is
additive; no existing table is rewritten.

## 3. Status by advertised item

| Advertised item | Status | Backend | Frontend | External requirement |
|---|---|---|---|---|
| Shopify | IMPLEMENTED, EXTERNAL CONFIGURATION REQUIRED | OAuth + Admin API + webhooks (`shopify.*`, `commerce.routes.ts`) | Onboarding connect flow; status/sync/disconnect in Sources | `SHOPIFY_API_KEY/SECRET`, OAuth callback, webhook secret |
| Instagram | IMPLEMENTED, EXTERNAL CONFIGURATION REQUIRED | `meta-social.connector.ts` (Page token → IG Business account, media, insights) | Connect form in Sources (Page access token) | Meta app with Instagram Graph API; linked Business account |
| Meta Ads | IMPLEMENTED, EXTERNAL CONFIGURATION REQUIRED | OAuth (`provider-oauth.service.ts`) + `meta-ads.connector.ts` (campaigns, ad sets, ads, insights) | OAuth popup + account chooser + disconnect | `META_APP_ID/SECRET/REDIRECT_URL`; ad account granted to the app |
| Klaviyo | IMPLEMENTED AND VERIFIED (mocked provider) | `klaviyo.connector.ts` (campaigns, lists, performance when a conversion metric exists) | Private-key connect form in Sources | Merchant private key with read scopes |
| Google Ads | IMPLEMENTED, EXTERNAL CONFIGURATION REQUIRED | OAuth + `google-ads.connector.ts` (campaigns, daily cost/impressions/clicks/conversions) | OAuth popup + customer chooser + disconnect | OAuth client **and approved developer token** |
| TikTok | BLOCKED — provider app review | `unavailable.connector.ts` refuses connect/sync with requirements | Shown as Unavailable with requirements; no Connect button | Approved TikTok Business API app + keys |
| WooCommerce | IMPLEMENTED AND VERIFIED (mocked provider) | `woocommerce.connector.ts` + mapper + HMAC webhook service | Store URL + consumer key/secret form in Sources | Read-only REST key pair; HTTPS store |
| Telemetry | IMPLEMENTED AND VERIFIED | Telemetry service/routes, PostHog (consent-gated), Langfuse (optional) | Existing telemetry surfaces | Optional analytics/tracing keys |
| Business Intelligence | IMPLEMENTED AND VERIFIED | Canonical context, sources, evidence ledger, Brain | Sources, product explorer, Brain window | — |
| Marketing Intelligence | IMPLEMENTED AND VERIFIED | Strategy/campaign/recommendation services with owner approval | Product explorer views | AI provider key for generation |
| Performance Intelligence | IMPLEMENTED AND VERIFIED | Outcome/learning loop, metric observations | Performance views | Connected data for real numbers |
| Governance & Compliance | IMPLEMENTED AND VERIFIED | Regulatory library, assessments, evidence operations | Governance view | Verified legal sources in the library |

Status meanings: **IMPLEMENTED AND VERIFIED** means tests exercise the real code
path through the API (with provider responses mocked where an external service is
required). **EXTERNAL CONFIGURATION REQUIRED** means the code is complete but the
owner must supply credentials/approval; none were invented. **BLOCKED** means the
provider itself does not permit access yet.

## 4. Provider setup requirements

### Meta Ads

1. Create a Meta app at <https://developers.facebook.com/apps> and add the
   Marketing API product.
2. Add `META_OAUTH_REDIRECT_URL` to **Valid OAuth Redirect URIs**.
3. Grant the app access to at least one ad account in Meta Business settings.
4. Set `META_APP_ID`, `META_APP_SECRET`, `META_OAUTH_REDIRECT_URL`.
5. Grant `ads_read` only. Brandzy never requests write permissions and never edits
   campaigns.

### Google Ads

1. Create an OAuth client (Web application) in Google Cloud Console and add
   `GOOGLE_ADS_REDIRECT_URL` as an authorized redirect URI.
2. Apply for a Google Ads **developer token** in the Google Ads API Center and
   wait for approval.
3. Set `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`,
   `GOOGLE_ADS_REDIRECT_URL`, `GOOGLE_ADS_DEVELOPER_TOKEN`.
4. For manager (MCC) accounts also set `GOOGLE_ADS_LOGIN_CUSTOMER_ID`.
5. Scope requested: `https://www.googleapis.com/auth/adwords`, read-only usage.

### WooCommerce

1. Enable HTTPS and the WordPress REST API (pretty permalinks).
2. WooCommerce → Settings → Advanced → REST API → Add key with **Read**
   permission.
3. The merchant pastes the store URL, consumer key and consumer secret in
   **Sources → Connected platforms**.
4. Optional webhooks: set `WOOCOMMERCE_WEBHOOK_SECRET` and
   `WOOCOMMERCE_WEBHOOK_CALLBACK_URL`; Brandzy registers order/product topics with
   the delivery URL `…?accountId=<connection id>`.
5. Customer PII is never stored; `customer_ref` is a one-way tenant-scoped hash.

### Klaviyo

1. Klaviyo → Settings → API keys → create a **private** key with read access to
   Campaigns, Lists and Metrics.
2. The merchant pastes it in Sources. The key is sealed at rest and never
   returned.

### Instagram

1. The Instagram account must be a Business/Creator account linked to a Facebook
   Page.
2. The Meta app needs Instagram Graph API and `pages_show_list`,
   `pages_read_engagement`, `instagram_basic`, `instagram_manage_insights`.
3. The merchant supplies a long-lived Page access token in Sources.
4. Unavailable insight metrics are reported as unavailable, never as zero.

### TikTok

Blocked: TikTok Business API access requires app review with an approved use
case. `TIKTOK_CLIENT_KEY`/`TIKTOK_CLIENT_SECRET` do not exist in this deployment;
the connector refuses to connect or sync and the UI shows the requirement. No
data is fabricated.

## 5. Environment variables

See `.env.example` (section **PROVIDER INTEGRATIONS**). Never commit real values.

| Variable | Used by |
|---|---|
| `APP_ORIGIN` | reset links and OAuth postMessage target |
| `META_APP_ID`, `META_APP_SECRET`, `META_OAUTH_REDIRECT_URL`, `META_GRAPH_VERSION` | Meta Ads (and the Meta app shared by Instagram) |
| `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REDIRECT_URL`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_API_VERSION` | Google Ads |
| `KLAVIYO_API_REVISION` | Klaviyo request header |
| `WOOCOMMERCE_WEBHOOK_SECRET`, `WOOCOMMERCE_WEBHOOK_CALLBACK_URL` | optional WooCommerce webhooks |
| `INTEGRATION_ENCRYPTION_KEY` | sealing every stored provider credential (required in production) |

WooCommerce and Klaviyo need **no** operator credential: the merchant supplies
their own key pair/private key, which is verified before it is stored.

## 6. Verification evidence

Commands and results are recorded in the milestone report. Relevant automated
coverage:

- `server/tests/provider-integrations.test.ts` — registry honesty, OAuth state
  single-use/expiry/tenant binding, WooCommerce connect/sync/dedupe/disconnect,
  webhook signature + replay, Klaviyo connect/sync/honest performance gap,
  tenant isolation, Business-Brain metric provenance.
- `server/tests/multi-source-intelligence.test.ts` — connector lifecycle and
  evidence-backed recommendation chain.
- `server/tests/shopify-oauth.test.ts`, `server/tests/shopify-webhook-pipeline.test.ts`
  — Shopify OAuth and webhook pipeline.
- `server/tests/business-brain.test.ts` — Brain context and provenance.

Provider responses in automated tests are mocked. That proves the integration
contract and failure handling; it does **not** prove live access to a real
Meta/Google/WooCommerce/Klaviyo account. Live access requires the owner
configuration in section 4 and was not fabricated here.

## 7. Live closure validation (external-configuration milestone)

Validated against the running dev deployment; no credentials were invented
and no mock was treated as a live connection:

- **OAuth / connect without configuration**: `POST /api/sources/meta_ads/connect`
  without a ticket and `shopify/connect` with a bogus store both fail closed
  for unpaid orgs with `PAYMENT_REQUIRED` — the server-side entitlement gate,
  never a fake-connected account. No provider account was created.
- **CSV import without payment**: `POST /api/products/import` returns
  `PAYMENT_REQUIRED` with `lastOrderStatus` provenance, not a silent success.
  Paid-path CSV import is covered by `server/tests/product-csv.test.ts`.
- **Payment**: `checkout-order` issues a real pending Razorpay order live;
  `verify-payment` with a wrong signature marks the order `failed`, writes a
  `billing.payment_verification_failed` audit event, and leaves the
  subscription `unpaid`/provisional. Full money movement (Razorpay
  test-checkout completion) was not performed — owner sandbox action.
- **Firebase**: live browser signup against `talos-login` returns
  `auth/operation-not-allowed` with the honest fail-closed message and no
  session. Server Admin SDK stays unconfigured (placeholder project/email in
  `.env`), so `/api/auth/firebase/exchange` answers
  `FIREBASE_AUTH_UNAVAILABLE`. `.env.example` now uses `talos-login` in both
  Firebase sections so client and server cannot skew again.
- **Brevo**: no API key or verified sender is configured; password-reset
  responses stay enumeration-safe with `deliveryConfigured:false`. Actual
  email delivery was not tested.

## 8. Known limitations

- Sync windows are bounded: Meta/Google performance (30 days), Instagram media
  (50 items), Klaviyo campaigns/lists (bounded pages), WooCommerce products
  (500/run) and orders (300/run). Bounds are reported in run details.
- Google Ads manager-account hierarchies may need `GOOGLE_ADS_LOGIN_CUSTOMER_ID`.
- Klaviyo campaign performance is skipped unless Klaviyo returns a conversion
  metric (e.g. “Placed Order”); it is never reported as zero.
- WooCommerce history before the first sync is unavailable; webhooks only apply
  after connection.
- All provider integrations are read-only. Brandzy does not create or edit
  campaigns, ad sets, budgets, products or orders.
- TikTok remains blocked by provider app review.
