# Brandzy Analytics and Reporting Architecture

**Status:** Design and honest capability map for the native Wix site. **No analytics connection is live for the native site because the site has not been created or deployed.** No sample statistics are presented as real data.
**Date:** 2026-12-24

---

## 1. Capability map (four categories)

### 1. Data available now

| Data | Where it comes from | Status |
| --- | --- | --- |
| Enquiry records | `BrandzyLeads` CMS (name, email, company, service interest, source, page, timestamp, consent, status) | **Not live yet** — collection not created. Once live, this is first-party lead data controlled by the studio. |
| Lead status pipeline | `status` field on `BrandzyLeads` | **Not live yet** |
| Email delivery attempt status | `acknowledgementStatus`, `notifyStatus` on `BrandzyLeads` | **Not live yet**; only distinguishes sent/failed/skipped, not opens or clicks |
| Current repository baseline | This repo and the live Wix Headless site (`headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com`) | Existing headless site only; not the new native site |

### 2. Data available after credentials/configuration

| Capability | What it gives | Requirement | Status |
| --- | --- | --- | --- |
| **Wix Analytics** (built-in) | Traffic sources, sessions, page views, behaviour reports, button clicks, traffic over time; CSV export of reports and scheduled report emails | Published native Wix site; some report customisation/subscriptions depend on plan | Platform feature; **not configured** |
| **Google Analytics 4** | Page views, sessions, acquisition, conversion events; Wix can send business events (page views, leads/sign-ups where defined) through the Google Tag integration | Wix **Premium** plan + connected domain + GA4 measurement ID (`G-…`) added in **Marketing Integrations → Google Tag** | **Not configured** |
| **Google Search Console** | Queries, impressions, clicks, indexing and site health; Wix Marketing Overview organic-search section uses GSC data once connected | Wix **Premium** plan + connected domain; connect through **SEO Setup Checklist / Marketing & SEO** or verification tag | **Not configured** |
| **Lead conversion basics** | Leads per period, by service interest, by source page; conversion rate = leads ÷ sessions (when sessions data exists) | `BrandzyLeads` + Wix Analytics; definitions agreed below | **Not built** |
| **Brevo transactional metrics** | Delivery/bounce data for acknowledgement/internal emails | Brevo account; only if Brevo path is used and API configured | **Not implemented** |

### 3. Integrations not implemented

| Capability | Why it is not implemented |
| --- | --- |
| Google Ads reporting (spend, clicks, conversions) | Paid search service is **Planned**; no Google Ads account access or developer token exists |
| Meta Ads / social platform performance reports | Live social publishing and paid media access are **Key Pending**; Meta app credentials and app review are not configured |
| Email campaign analytics (opens, clicks, unsubscribes) | Email marketing is **Planned**; no sending platform or list is configured; Brevo is only wired for transactional notifications and is untested |
| Affiliate, video, influencer performance reporting | Those services are **Planned**; no platform connectors exist |
| Automated cross-channel client dashboards | Requires multi-client tenant isolation and data-access design; not built |
| Custom client-facing analytics portal | Would turn Brandzy into a software product; out of scope unless explicitly requested |
| Automated PDF report generation / exports outside Wix and GA4 | Not built |

### 4. Features requiring external provider approval or owner action

| Feature | Requirement |
| --- | --- |
| GA4 connection | Owner must create GA4 property and add measurement ID; Wix site must be on Premium with connected domain |
| Google Search Console | Owner must verify domain and grant access; Premium plan + connected domain |
| Meta Ads / social insights | Meta app, business verification, permissions and App Review |
| Google Ads data | Google Ads manager account, developer token approval, OAuth consent |
| Brevo sending notifications | Owner must create Brevo account, verify sender domain, create API key and store secrets in Wix Secrets Manager |
| Email marketing list | Owner must choose provider, define consent language, set up double opt-in and unsubscribe handling |

---

## 2. Reporting design for Brandzy's own site

### 2.1 Metric definitions

- **Session:** one visit as counted by the analytics source (Wix Analytics or GA4). Do not mix sources in one chart without labelling them.
- **Enquiry / lead:** a row in `BrandzyLeads` with `status` not equal to `spam` or `lost`, counted by `createdAt`.
- **Qualified lead:** `status` is `qualified`, `proposal` or `won`.
- **Lead conversion rate:** enquiries ÷ sessions for the same period and source. If session data is missing, do not show a rate.
- **Service interest mix:** count of enquiries by `serviceSlug`; empty means "Not sure yet".
- **Source page:** `contact_page` vs `service_page`; optionally `pageUrl` path (strip query strings and personal data before reporting).
- **Acknowledged / notified:** status fields on the lead row; these are operational, not marketing performance metrics.

### 2.2 Monthly studio report (manual or Wix Analytics export)

Suggested one-page structure:

1. **Period and source:** date range, data source(s), any known gaps.
2. **Summary:** sessions, enquiries, qualified leads, conversion rate (only where denominator exists).
3. **Channels:** organic search, direct, social, referral — label the source and note that attribution is approximate.
4. **Service interest:** a simple table or bar chart of enquiries by service.
5. **What changed:** a short, plain-language note on notable changes and possible causes (marked as hypothesis, not fact).
6. **Next actions:** one to three priorities for the next month.

Charts must follow the Brandzy palette: Dark Void/Maui Mist backgrounds, Dark Maroon bars or lines, Shining Knight axes and gridlines. If a chart is shown as a design preview with non-real data, label it clearly **"Illustrative sample data — not business results"**.

### 2.3 Exports

- **Wix Analytics:** download reports as CSV from All Reports; subscribe to scheduled report emails where the plan allows.
- **GA4:** use GA4 reports and its data export features; these are Google-provided, not built by Brandzy.
- **Leads:** export `BrandzyLeads` from Wix CMS to CSV. Restrict access to studio owners/admins and avoid storing exports in shared public folders.

---

## 3. Client reporting (future)

Client reporting would need each client's own data sources, written access permission and strict separation between clients. **Do not build a shared dashboard that mixes client data.** Before any client reporting feature is implemented:

1. Define tenant isolation at the data level (separate collections/sites or per-client access scopes).
2. Confirm which provider credentials the client will grant, and whether they are read-only.
3. Ensure no client can read another client's data, including through exports and logs.
4. Define data-retention and deletion rules.
5. Test isolation with separate test accounts before onboarding real clients.

This is not implemented and is not claimed as a capability.

---

## 4. What not to do

- Do not display invented traffic, leads, revenue, ROAS or ranking charts.
- Do not present platform-reported conversions as verified sales without reconciliation.
- Do not claim GA4 or Search Console is connected until the connection is visible in the Wix dashboard and data is confirmed.
- Do not store analytics exports containing personal data in the repository.
- Do not add third-party tracking scripts through Custom Code without a consent decision and owner approval; Wix's Custom Code has no access to Wix APIs and new frontend security rules may block snippets.
