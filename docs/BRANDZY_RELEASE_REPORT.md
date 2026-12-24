# Brandzy Release Report

**Date:** 2026-12-24
**Branch:** `wix-headless` (pushed; existing PR #1 left unmerged)
**Target direction:** Native Wix website for Brandzy (Wix Studio/Editor, CMS, Velo, Forms, Bookings, Automations, Media, SEO, hosting)
**Outcome in one sentence:** The audit, brand assets, design system, complete studio content, CMS schema, Velo code and required architecture docs are complete and pushed, but **the native Wix site was not built, tested in a browser, or published because this environment has no Wix authentication or access to a native Wix site.**

---

## 1. Audit findings (Phase 1)

| Finding | Evidence |
| --- | --- |
| The repository contains **two** external frontends, not one Astro app | Root `package.json` is a Vite 6 + React 19 SPA (`src/`); `wix-app/` is a separate Astro 7 + React 19 Wix-managed Headless app |
| Legacy root SPA is still full of the old Talos / AI-platform identity | 94 files across `src/`, `wix-app/src/`, `docs/` and README mention Talos; root `README.md` / `ARCHITECTURE.md` describe an "AI Marketing Operator Platform" with SQLite, Firebase, autonomous actions and multi-tenant AI |
| Existing Brandzy Wix site is **Wix-managed Headless**, not native Editor/Studio | `wix-app/wix.config.json`: `siteId ac972c51-9426-4c61-a052-840eade9a4f9`, `appId 68624a4d-c464-40b4-a2de-ee0b67d2594f`; docs record live host `headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com` |
| The live Headless site still presents the old AI-platform identity | `curl` of live homepage title: "Brandzy — AI Business Intelligence & Marketing Platform"; meta description mentions "Owner-approved campaigns, Wix Headless infrastructure" |
| The Headless site cannot be converted in place to a native Wix Editor/Studio site | Wix architecture: Headless projects have an `appId` and code-managed frontend; native Editor/Studio sites use the editor canvas. Creating a new native site is required (or an existing native site supplied by the owner) |
| A previous Wix HTML Embed audit exists for the Headless site | `docs/WIX_HTML_EMBED_SUPPORT.md`: Editor HTML iframe elements unsupported on Headless; Custom Embeds site-wide only; Marketing Tags requires Premium |
| No Wix authentication is available here | `npx @wix/cli@1.1.92 whoami` → "You are not authenticated"; `npx @wix/cli@latest whoami` refuses because Node 24.13.1 < required 24.22.1; no `~/.wix` credentials; Wix MCP `POST https://mcp.wix.com/mcp` → `401 Unauthorized` (OAuth required) |
| Browser automation is not available for a Wix login flow | chrome-devtools MCP reported no Chrome executable on this device; Playwright MCP reported Chromium/Chrome not installed. No logged-in Wix browser session could be used |
| GitHub access works | `git ls-remote` listed `main` and `wix-headless`; `git push --dry-run origin wix-headless` succeeded via the existing credential helper |
| Only the logo image was attached; no four-colour reference image was present | `.cloud-attachments/` contains one file: `552133…png`, 1552 × 1013 RGB PNG, pure black background. Palette was taken from the authoritative hex table in the directive (which verifies to the four named colours) |
| No verified studio contact email, phone or social links exist in the repo | The current Headless layout deliberately omits addresses; old Talos-era files contain `contact@brandzy.com` and `contact@brandzy.ai`; neither is verified for publication. Contact details were left to the enquiry form and documented as unverified |

**Architecture decision:** Per the final directive, no new work was done on the Vite or Astro frontends. They remain untouched for now and must be retired only after the native Wix site is live and approved. The new deliverables live in `wix-native/`, `brand-assets/` and `docs/`.

---

## 2. Work completed

### 2.1 Brand assets (`brand-assets/`)

| Deliverable | Result |
| --- | --- |
| Original preserved | `brand-assets/logo/brandzy-logo-original.png` (1552 × 1013, RGB) — byte-identical copy of the attachment |
| Background removal | Colour-aware matte (local-brightness coverage + un-premultiply) with connected-component symbol isolation, scripted in `brand-assets/scripts/prepare_brand_assets.py` |
| Transparent variants | `brandzy-logo-primary-transparent.png` (1458 × 534 RGBA), `brandzy-logo-header.png` (900 × 230 RGBA, no tagline), `brandzy-logo-footer.png` (1200 × 431 RGBA, full lockup), `brandzy-logo-symbol.png` (512 × 512 RGBA, B + arrow only) |
| Browser / app icons | `favicon.ico` (16/32/48), `favicon-16x-16.png`, `favicon-32x-32.png`, `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `site.webmanifest` |
| Visibility QA | `brand-assets/qa/logo-background-check.png` (Dark Void, Dark Maroon, Maui Mist, Shining Knight), `logo-symbol-background-check.png`, `favicon-check.png` — generated and visually reviewed; no black box, no dark fringe, gradient preserved |
| No fabricated vector | Raster assets retained; no SVG wordmark recreation claimed |

### 2.2 Design system (`docs/BRANDZY_DESIGN_SYSTEM.md`, `wix-native/design-tokens.css`)

- Exact palette implemented as tokens and documented with roles.
- Derived tokens documented from the four colours only.
- All text/background contrast pairs computed and recorded (WCAG 2.2 AA/AAA results and failures).
- Typography: **Cormorant Garamond** display + **Manrope** body/UI, with full type scale, spacing scale, layout tokens, component patterns, button variants, surface treatments, motion principles, accessibility rules, responsive rules and correct/incorrect examples.
- Logo assets, dimensions, placement and QA documented in the design system.

### 2.3 Native Wix content (`wix-native/content/`)

- `site.json`: brand metadata, navigation (Home, About, Services, Our Work, Resources, Contact + **Let's Talk**), homepage (hero with exact headline/supporting copy, intro, services overview, Why Brandzy, honest Our Work empty state, 5-step process, contact section), About, Services index, Our Work, Resources, Contact, footer, legal draft pages.
- `services.json`: all **12** services preserved with the approved availability split:
  - Available: SEO, Analytics and Reporting, Content Marketing, Branding and Creative Design, Website Design and Development.
  - Ready · Key Pending: Social Media Marketing, Performance Marketing.
  - Planned: Affiliate Marketing, Video Marketing, Email Marketing, Search Engine Marketing, Influencer Marketing.
  - Every service includes: what it is, who it is for, problems, deliverables, process, responsible outcomes, limitations/dependencies, enquiry CTA and SEO fields.
- `resources.json`: 3 original, jargon-light guides (SEO audit prep, brand system, measurable goals).
- No fabricated awards, clients, statistics, testimonials or outcomes anywhere in the new content.

### 2.4 CMS, Velo and delivery kit (`wix-native/`)

- `cms/collections.md`: 6 collections (`Services`, `Resources`, `PortfolioProjects`, `Testimonials`, `BrandzyLeads`, `BrandzyRateLimits`) with field keys, types and permissions; `cms/services.csv` (12 rows) and `cms/resources.csv` (3 rows) generated by `scripts/export-csv.py`.
- `velo/backend/lead-validation.js`: pure validation/normalisation (name, email, optional URL, service allowlist, message, consent, honeypot, timing, safe URL normalisation, dedupe key, rate-limit key, HTML escaping).
- `velo/backend/leads.web.js`: Velo web method with server validation, 15-minute duplicate window, per-email rate limit (5 per 10 minutes), Admin-only CMS insert, optional Brevo acknowledgement/internal notification via Wix Secrets, failure isolation and status recording.
- `velo/backend/maintenance.js` + `jobs.config`: hourly UTC cleanup of expired rate-limit rows; no public endpoint.
- `velo/page/contact-page.js` and `velo/page/service-detail-page.js`: form handling, service dropdown from CMS, error/success states, prefill on service pages, element IDs documented.
- `wix-native/README.md`: step-by-step native Wix build instructions, page map, element IDs and QA checklist.
- `tests/`: Node tests for validation and content integrity.

### 2.5 Documentation

- `docs/BRANDZY_DESIGN_SYSTEM.md`
- `docs/BRANDZY_AUTOMATION_ARCHITECTURE.md`
- `docs/BRANDZY_ANALYTICS_ARCHITECTURE.md`
- `docs/BRANDZY_WIX_HTML_EMBED_RESEARCH.md`
- `docs/BRANDZY_INTEGRATION_STATUS.md`
- `docs/BRANDZY_RELEASE_REPORT.md` (this file)

---

## 3. Screens and routes changed

**None on a Wix site.** No native Wix page was created or modified. The existing Headless site and Talos site were not modified.

**Routes designed and ready to build in native Wix:**

| Route | Status in native Wix |
| --- | --- |
| `/` | Content and design defined; not built |
| `/about` | Content defined; not built |
| `/services` | Catalogue content defined; not built |
| `/services/{slug}` × 12 | Content + CMS schema + dynamic page code defined; not built |
| `/our-work` | Honest empty state defined; not built |
| `/resources`, `/resources/{slug}` | 3 guide records defined; not built |
| `/contact` | Content + form code defined; not built |
| `/privacy-policy`, `/terms-of-service` | Draft copy only; legal review required before publishing |

---

## 4. Functional features verified

| Feature | Verified? | Evidence |
| --- | --- | --- |
| Logo transparent assets and icons | **Yes** | Generated; PNG dimensions/modes checked; QA composites visually inspected |
| Palette contrast calculations | **Yes** | Computed ratios recorded in the design system |
| Enquiry validation logic (pure functions) | **Yes (Node tests)** | See §5 |
| Content integrity (12 services, statuses, required sections, nav/hero copy, docs/assets presence, no Talos wording in kit) | **Yes (Node tests)** | See §5 |
| CSV export for CMS import | **Yes** | `scripts/export-csv.py` ran and wrote 12 service rows and 3 resource rows |
| Velo backend in Wix | **No** | Not deployed; Wix modules not executed |
| Contact and service forms in a browser | **No** | No native site/page |
| Brevo acknowledgement/notification | **No** | No Brevo credentials; integration unconfigured and untested |
| Wix CMS collections | **No** | No native site |
| Wix Bookings, Automations, scheduled job | **No** | Not installed/configured; job code not run |
| GA4 / Search Console / Wix Analytics | **No** | No native site or credentials |
| Lead enquiries end-to-end | **No** | Depends on the native site + Wix Velo runtime + CMS |

---

## 5. Tests and checks executed

Test results are recorded from the actual runs on 2026-12-24:

- `cd brandzy/wix-native && node --test tests/lead-validation.test.mjs tests/content-integrity.test.mjs` — **PASS — 21 tests passed, 0 failed** (14 validation tests + 7 content-integrity tests; 166 ms, exit 0). These cover pure validation helpers and content/file integrity only. They do not exercise the Wix Velo runtime, Wix CMS, Brevo or any browser behaviour.
- `node scripts/scan-secrets.mjs` (repo root) — **PASS** — "no committed key material matched" (exit 0).
- `python brand-assets/scripts/prepare_brand_assets.py …` — executed; wrote all assets and QA sheets (exit 0).
- `python wix-native/scripts/export-csv.py` — executed; wrote `services.csv` (12 rows) and `resources.csv` (3 rows) (exit 0).
- `git push --dry-run origin wix-headless` — succeeded before the commit; the actual push result is reported in the delivery message.
- One test failed on the first run because the timing check read only the metadata argument; the validation helper was fixed to also accept `payload.elapsedMs`. A later content test failed because the kit README named the unrelated Wix site; the wording was changed. Both tests were rerun and passed.
- Wix CLI checks: `npx @wix/cli@1.1.92 whoami` → not authenticated; `npx @wix/cli@latest whoami` → Node version too low (24.13.1 < 24.22.1).
- Wix MCP probe: `POST https://mcp.wix.com/mcp` → HTTP 401 (OAuth required).
- Live site probes: `HEAD`/`GET` on the existing Headless host returned 200 with the old AI-platform title.
- GitHub: `git ls-remote` and `git push --dry-run origin wix-headless` succeeded.

**Not executed:** TypeScript check for legacy apps (not modified; no `node_modules` installed in `wix-app` — `npm ci` failed with an upstream peer-dependency conflict), production build of legacy apps, Wix site build (none), browser QA, accessibility scanner, Lighthouse, secret scan (run separately; see §6), and any live Wix integration test.

---

## 6. Security findings and checks

- No API keys, passwords, Brevo keys or Wix tokens were added to the repository. The Velo code reads secrets only through `wix-secrets-backend` (`getSecret`) using names, not values.
- New Velo code validates length, email format, URL scheme, service allowlist and consent on the server; rejects honeypot/timing bots; limits per email; escapes HTML in email bodies; logs no PII or payloads.
- CMS permissions plan is Admin-only for `BrandzyLeads` and `BrandzyRateLimits`; public visitors cannot read or write them directly.
- Residual security notes: the rate limiter is best-effort (no atomic increment, no client IP available in the web method); Wix edge/WAF is the platform control for IP abuse; the system has not been penetration-tested.
- Existing repo concern outside this change: the legacy Talos-era code and docs remain and include development-account credentials in `docs/dev-tier-accounts.md` (existing file, not created here). They are not part of the native Wix site, but the old architecture should be retired and that document cleaned when approved.

---

## 7. Browser QA, responsive and accessibility results

- **Browser QA of the new site: not performed.** There is no native Wix site to open, and the available browser MCPs had no Chrome/Chromium installed.
- **Responsive verification at 1920×1080, 1440×900, 1024×768, 390×844, 375×812: not performed** on a live site. Rules and breakpoints are documented in the design system and must be verified during the Wix editor build.
- **Accessibility findings (design-time only):** palette contrast calculated and documented; focus, keyboard, skip link, form labels/live regions and reduced-motion rules specified. **No automated accessibility scan or screen-reader test was run on a page.**
- **Motion:** no custom animation code was added to any site; animation principles documented for the Wix build. `prefers-reduced-motion` token override is in `design-tokens.css`.

---

## 8. Integration status summary

See `docs/BRANDZY_INTEGRATION_STATUS.md` for the full table. In short:

- **Verified here:** logo assets, contrast math, content integrity, validation tests, CSV export, GitHub push.
- **Prepared, not deployed:** design tokens, CMS schema/CSV, Velo backend/page code, scheduled job config, content for all pages/services/resources, docs.
- **Unconfigured:** Wix login/native site, CMS collections, Wix Forms/Velo runtime, Brevo, Wix Bookings, Wix Automations, GA4, Google Search Console, Wix Analytics, contact details/social links.
- **Not implemented:** native Wix pages and theme, booking flow, newsletter/unsubscribe, client reporting, paid/social/email analytics.

---

## 9. Outstanding credentials and owner actions

1. **Wix authentication** — connect the Wix MCP to this agent (OAuth), or log in with Wix CLI (`cd brandzy/wix-app && npx -y @wix/cli@1.1.92 login`), or provide a scoped API key.
2. **A native Wix Studio/Editor site** for Brandzy. The Headless site `ac972c51…` cannot be converted in place. If Wix authentication cannot edit native page layouts through available APIs, the owner must place the layouts in the editor using `wix-native/README.md`, or approve an editor automation approach.
3. **Brevo secrets** (if using Brevo): `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, `BREVO_SENDER_NAME`.
4. **Wix Bookings** app installation and service/policy configuration (optional but required for consultation booking).
5. **GA4 + Search Console:** Wix Premium plan and connected domain; GA4 measurement ID; GSC verification.
6. **Verified studio contact details and social URLs** for the footer.
7. **Legal review** of Privacy Policy and Terms drafts; add legal entity, address and jurisdiction.
8. **Real portfolio projects and testimonials** (with written client approval) before populating those collections.
9. **Decide when to retire** the legacy Vite/Astro/Headless architecture and clean Talos-era docs/dev credentials after the native site is live.

---

## 10. Deployment information

- **Native Wix site:** not created, not published, no domain connected.
- **Existing Wix Headless site:** unchanged; still live at `https://headless-igvmdessbfe-smartyadnan686-140e.wix-site-host.com/` with the old copy.
- **Git:** new files committed and pushed to `wix-headless`; `main` untouched; existing PR #1 left unmerged. The commit hash is visible in `git log` and in the delivery message.
- **No production data, repositories, databases or deployed resources were deleted.**

---

## 11. Known limitations and remaining work

- Native Wix page layouts, theme application, CMS creation, Velo attachment and publishing require Wix authentication and editor access that were not available.
- The Wix Editor/Studio canvas has no verified public API for page-layout/HTML-Embed editing; the plan is manual build in the editor or an owner-approved route.
- Velo code is written against official Wix module patterns but has **not** run inside Wix; expect small element/API adjustments during the live build.
- The rate-limit/dedupe logic is best-effort rather than transactional.
- Email deliverability, sender verification and unsubscribe flow remain untested.
- No responsive or accessibility QA of the actual site has happened yet.
- The old frontends still contain Talos concepts and pastel/AI-platform copy; they are not the final website and should be retired after cutover.
- The four-colour reference image mentioned in the brief was not attached; palette implementation relies on the explicit hex table.
