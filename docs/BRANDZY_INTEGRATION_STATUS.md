# Brandzy Integration Status

**Date:** 2026-12-24
**Branch:** `wix-headless` · **Existing PR:** `https://github.com/GraySilverstein/brandzy/pull/1` (not merged, not touched)
**Native Wix site:** none created yet. Existing Brandzy Wix site `ac972c51-9426-4c61-a052-840eade9a4f9` is Wix-managed **Headless** (Astro) and is unchanged by this pass.
**Talos Wix site:** `7a09bc27-1cdd-466a-9023-85fdce243d3c` — not touched.

Status legend: **Implemented & verified** (executed and observed here) · **Prepared, not deployed** (code/content exists, not executed in Wix) · **Unconfigured** (needs credentials/owner setup) · **Missing** · **Not implemented**.

| Area | Status | Detail / evidence |
| --- | --- | --- |
| GitHub branch access | Implemented & verified | `git ls-remote` and `git push --dry-run origin wix-headless` succeeded with existing credential helper. Final commit/push is reported separately below. |
| Repository audit | Implemented & verified | Inspected `src/` (legacy Vite + React 19 Talos-heavy SPA), `wix-app/` (Astro 7 Wix Headless app), `wix.config.json`, `package.json`, docs and existing tests. 94 files in `src`, `wix-app/src`, docs and README mention Talos. |
| Logo asset preparation | Implemented & verified | `brand-assets/scripts/prepare_brand_assets.py` created transparent lockups, header/footer variants, isolated symbol, favicons, app icons and QA composites. Original 1552×1013 RGB black-background PNG preserved unchanged. QA images were visually inspected on all four brand colours. |
| Brand palette / contrast verification | Implemented & verified | Contrast ratios computed for all four-colour pairs; tokens and rules documented in `docs/BRANDZY_DESIGN_SYSTEM.md`. |
| Design system & tokens | Implemented & verified | `wix-native/design-tokens.css` and design system doc created; content-integrity test checks exact hex values and fonts. |
| Site & service content (native Wix) | Implemented & verified (content only) | `wix-native/content/site.json` (homepage, About, Services index, Our Work, Resources, Contact, footer, legal drafts), `services.json` (all 12 services, required sections, approved statuses), `resources.json` (3 guides). Content-integrity tests cover structure/statuses. |
| Enquiry validation logic | Implemented & verified (Node only) | `lead-validation.js` unit-tested with Node: valid/invalid inputs, honeypot, timing, URL safety, dedupe key, rate-limit key, HTML escaping. See `docs/BRANDZY_RELEASE_REPORT.md` for the test result. |
| Velo backend (leads web method, maintenance, jobs.config) | Prepared, not deployed | Code complete in `wix-native/velo/`; imports Wix modules (`wix-data`, `wix-web-module`, `wix-secrets-backend`, `wix-fetch`). **Not executed inside Wix.** |
| Velo page code (contact, service detail) | Prepared, not deployed | Element IDs documented in file headers. **Not attached to any page; not tested in a browser.** |
| CMS collections | Unconfigured | `wix-native/cms/collections.md` defines 6 collections; CSV seeds generated (`services.csv` 12 rows, `resources.csv` 3 rows). No collection exists on a native site. |
| Native Wix site creation / theme / pages | **Not implemented — blocked** | No Wix authentication exists here (Wix CLI `whoami` reports not authenticated; Wix MCP requires OAuth and is not connected; no Chrome installed for browser MCP). Creating a native Studio/Editor site and placing page elements cannot be done with the available unauthenticated tools. |
| Wix CMS on live site | Unconfigured | No native site to hold collections. Existing Headless site has collections per earlier docs; not modified. |
| Wix Forms / Velo forms | Unconfigured | Native Velo form design is in the kit; no live form. |
| Wix Members | Not needed for launch | No member login is required for a studio brochure/enquiry site. Do not add unless a real requirement appears. Existing Headless Members setup untouched. |
| Wix Bookings (consultation) | Unconfigured / not installed | Setup, time-zone, cancel/reschedule and double-booking checks documented in `docs/BRANDZY_AUTOMATION_ARCHITECTURE.md` §4. No booking provider assumed. |
| Wix Automations | Unconfigured | Planned triggers/actions documented; none created. CMS "Item added" is the current trigger for CMS form submissions; "CMS form submitted" is no longer offered for new automations. |
| Brevo email | Unconfigured | Velo backend code can send acknowledgement and internal notification through Brevo REST when secrets exist. No `BREVO_*` secrets in this environment; **not tested**. Without secrets it records `skipped_not_configured`. Brevo is not a native Wix Automations action. |
| Newsletter / unsubscribe | Not implemented | Requires explicit separate opt-in, double opt-in where applicable and unsubscribe handling; not built. |
| Wix Scheduled Jobs | Prepared, not deployed | `jobs.config` + `maintenance.js` (hourly UTC cleanup of expired rate-limit rows). Native Editor/Studio supports `jobs.config`; Headless does not (per repo docs). Not verified on a live site. |
| Wix Analytics | Unconfigured | Built in for published sites, free; no native site to show data. |
| Google Analytics 4 | Unconfigured | Requires Wix Premium + connected domain + owner GA4 measurement ID via Marketing Integrations → Google Tag. |
| Google Search Console | Unconfigured | Requires Wix Premium + connected domain + owner verification/access via SEO & GEO/SEO Setup Checklist. |
| Paid media / social / email campaign reporting | Not implemented | Services are Planned/Key Pending; no ad or social API credentials or approvals. Do not present as available. |
| Client-facing multi-tenant reporting | Not implemented | Requires strict tenant isolation design and testing first. |
| HTML Embed research | Completed (research) | `docs/BRANDZY_WIX_HTML_EMBED_RESEARCH.md`; native HTML iframe element is sandboxed and manual; no verified public API for page-canvas/HTML Embed management. No embed added. |
| Old standalone frontends | Retain temporarily | Legacy Vite SPA and `wix-app` Astro Headless app remain in the repo, untouched. They must be retired only after the native Wix site is live and approved. Per the directive, no new work was done on them and they are not the final website. |
| Native Wix deployment / publishing | **Not implemented — blocked** | No Wix login, no native site. Nothing published. |

---

## Credentials and owner actions required

### To unblock the native Wix build

1. **Wix authentication** — either connect the Wix MCP server (`https://mcp.wix.com/mcp`) to this agent with an account that can manage Brandzy, or run `wix login` in `brandzy/wix-app` (CLI v1.1.92 works on the installed Node 24.13.1; CLI 1.2.29 requires Node ≥ 24.22.1), or give the agent a scoped Wix API key.
2. **A native Wix Studio/Editor site** for Brandzy (new site ID), or explicit owner approval and hands-on-editor execution. The Headless site `ac972c51…` cannot become a native Editor site.
3. **Owner-side editor placement** if API access remains read/content-only: native page layouts, adding the HTML/Velo elements and publishing from the editor is a manual owner task.

### To activate integrations after the site exists

| Integration | Needs |
| --- | --- |
| Brevo notifications | `BREVO_API_KEY`, verified `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, optional `BREVO_SENDER_NAME` in Wix Secrets Manager |
| Wix Bookings | Install app, create discovery-call service, set availability, time-zone display, cancel/reschedule policy, notifications |
| Wix Automations | Create and test automations; avoid duplicate acknowledgements with Brevo |
| GA4 | Wix Premium + connected domain + GA4 measurement ID in Marketing Integrations |
| Google Search Console | Wix Premium + connected domain + verified access |
| Contact details in footer | Verified studio email/phone/social URLs (none are verified today) |
| Legal pages | Owner/legal review of Privacy Policy and Terms drafts; add legal entity, address, jurisdiction |
| Portfolio / testimonials | Real, client-approved projects and quotes only |
