# Brandzy Editorial App — Status and Verification

**Date:** 2026-12-28
**Location:** `editorial/` (React + Vite + TypeScript)
**Companion guides:** [`editorial/README.md`](../editorial/README.md) · [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md) (live Freebuff Sites deployment, production checks, Wix readiness and domain steps) · [`BRANDZY_CONTACT_AUDIT.md`](BRANDZY_CONTACT_AUDIT.md) (official contact details, link tests and location audit) · [`BRANDZY_DESIGN_AUDIT.md`](BRANDZY_DESIGN_AUDIT.md) (screenshots, palette, logo and responsive audit) · [`BRANDZY_MOTION_AUDIT.md`](BRANDZY_MOTION_AUDIT.md) (motion, glow, reduced-motion audit and before/after recordings)

---

## 1. Outcome

The Brandzy editorial magazine identity is implemented as a portable React + Vite + TypeScript application, separate from the legacy Vite/Astro/Headless work and the separate Talos site. It is live standalone on Freebuff Sites at **https://brandzy-owdhuw.freebuff.site** and prepared for embedding in a Wix host through HTTPS. Deployment details: [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md).

Implemented surface:

- Magazine masthead, issue label `Issue 01 / 2026 / The Building Brands Issue`.
- Cover-story hero, Editor's Note, The Index, Behind the Work, Featured Stories, The Journal.
- The Next Edition: blue closing contact feature using approved `#0062F5` with `#F5F5F5` text, white CTA, contour lines and the four contact columns.
- The Colophon: magazine-style footer with official logo, edition meta, link columns, the four-column contact band **INQUIRIES / CONNECT / STUDIO / REACH OUT** and the studio enquiry route.
- Central contact configuration (`editorial/shared/contact-config.mjs`): single source for `brandzy26@gmail.com`, `+91 9573749378`, WhatsApp `https://wa.me/919573749378`, Instagram and the four footer columns. Used by footer, Contact page, The Next Edition, mobile drawer and enquiry form disclosure via `ContactGrid.tsx`.
- Editorial service catalogue plus all 12 service detail pages with statuses preserved; each detail page has an accent-matched service file image.
- Service taxonomy pass and exhaustive reference re-audit (2026-12-28, deployed to production at commit `2b5f1c6`): 162 service types across the 12 services (104 reference-sourced type entries, 58 Brandzy-authored types; 2 further reference names map as links to dedicated services 09 and 12, giving 106 reference-listed entries in total: 98 named sub-services + 8 platforms). Single canonical model: extracted baseline `reference-inventory.mjs`, `taxonomy-reference.mjs`, `taxonomy-brandzy.mjs`, `service-taxonomy.mjs`, consumed by `service-registry.mjs`. Primary service → category → type → offerings → description. Every type and category records its source (`reference`, `expanded`, `brandzy`). Every type inherits its parent status and has its own page `/services/:slug/:typeId`. See [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md). Mega-menu and mobile drawer use progressive disclosure; service pages and overview cards have working expandable categories and types; type pages show offerings, siblings, related types, related services and a preselected enquiry form. Brand colours are more visible (six-colour ribbons, light paper spreads, blue quote block, red accent for 07, orange for 09, prism contour lines). Typography pass: `--text-dim` secondary text switched to `--text-muted`, small numerals to cyan, sizes raised and contrast audited. See [`BRANDZY_SERVICE_TAXONOMY.md`](BRANDZY_SERVICE_TAXONOMY.md) and [`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](BRANDZY_TAXONOMY_UPGRADE_REPORT.md).
- Canonical service registry (`editorial/shared/service-registry.mjs`) drives service order, IDs, numbers, names, routes, availability labels, summaries and accents. The mega-menu columns (01–06 and 07–12), homepage index, services overview, footer links, mobile drawer, related services, sitemap order, form options and server validation all consume the same registry. Existing service URLs are unchanged.
- About, Our Work honest empty state (typographic empty archive plate, no invented case studies), Resources/The Journal with 3 original guides and article pages, Contact, draft Privacy/Terms, 404.
- Official Brandzy logo PNG used unchanged in masthead and colophon on `#050505` with `mix-blend-mode: lighten`; original 1552×1013 asset.
- Approved 14-colour palette centralised in `src/styles/tokens.css`; blue dominant, cyan secondary, other brand colours reserved for service accents, status and editorial artwork.
- Manrope only, self-hosted. Seven original editorial still-life images in `public/editorial/`; no text, logos, people or client work.
- Motion and atmosphere enhancement pass: Framer Motion page transitions, one-shot IntersectionObserver editorial reveals and staggered groups, CSS blue/cyan ambient glow, desktop-only pointer light, refined hover/focus states, contour-line draws and full reduced-motion handling. No new dependency; no redesign.
- Contact form with shared client/server validation, honeypot, timing bot check, 15-minute duplicate protection, per-email rate limit, D1 lead storage in production (JSON storage in the optional Node server), and optional Brevo email via Worker secrets.

Key files:

- App: `editorial/src/`
- Content: `editorial/src/content/site.json`, `services.json` (long-form copy keyed by stable service ID), `resources.json`
- Canonical service registry: `editorial/shared/service-registry.mjs` + `service-registry.d.mts`
- Central contact config: `editorial/shared/contact-config.mjs` + `contact-config.d.mts`
- Shared contact grid: `editorial/src/components/ContactGrid.tsx`
- Shared validation: `editorial/shared/lead-validation.mjs` (re-exports service slugs and names from the registry)
- Contact API/server: `editorial/worker/index.mjs` (production Worker + D1), `editorial/server/contact-service.mjs`, `editorial/server/index.mjs` (optional self-hosting)
- Deployment: `deploy.json` (Freebuff Sites manifest), `editorial/scripts/build-worker.mjs`, `editorial/public/_headers`, `_redirects`, `editorial/public/robots.txt`, `sitemap.xml`
- Deployment record: `docs/BRANDZY_DEPLOYMENT.md`
- Iframe height messaging: `editorial/src/lib/embed.ts`
- Editorial art and contours: `editorial/src/components/EditorialArt.tsx`, `ContourLines.tsx`
- Motion primitives: `editorial/src/components/Reveal.tsx`, `RevealGroup.tsx`, `editorial/src/lib/reveal.ts`, `editorial/src/lib/pointerGlow.ts`
- Verification script: `editorial/scripts/verify-ui.mjs` (130 checks)
- Taxonomy: `docs/BRANDZY_SERVICE_TAXONOMY.md`, upgrade report `docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md`, screenshots in `docs/screenshots/taxonomy/`
- Contact audit: `docs/BRANDZY_CONTACT_AUDIT.md`
- Design audit: `docs/BRANDZY_DESIGN_AUDIT.md` + screenshots in `docs/audit/`
- Motion audit: `docs/BRANDZY_MOTION_AUDIT.md` + before/after media in `docs/audit/motion/`

---

## 2. Checks actually run

| Check | Result |
| --- | --- |
| `npm run build` (`tsc --noEmit` + Vite production build, 2026-12-28 taxonomy pass) | Passed |
| `npm test` (18 Node tests: validation, duplicate, concurrency, rate limit, Brevo configured/failure, config, canonical service order/routes/IDs, central contact config, conflicting-contact scan, taxonomy completeness, entry-by-entry reference inventory comparison with source labels, Brandzy/empty/missing reference honesty, unique type routes) | 18/18 passed |
| `node scripts/verify-ui.mjs` (local Edge via `playwright-core`, 2026-12-28 exhaustive re-audit pass; build with `VITE_WIX_PARENT_ORIGINS=http://127.0.0.1:4180`) | 130/130 passed |
| `npm run build:deploy` with production `VITE_SITE_URL` and exact Wix `VITE_WIX_PARENT_ORIGINS` (2026-12-28 deployment, commit `2b5f1c6`) | Passed |
| Live production browser suite against `https://brandzy-owdhuw.freebuff.site` (2026-12-28, commit `2b5f1c6`) | 29/29 passed |
| Live preview browser suite (2026-12-28, preview deploy `brandzy-preview-deploy-06`) | 29/29 passed |
| Previous live production suite (2026-12-24, commit `e5696a8`) | 56/56 passed |
| Production deployment of the 2026-12-28 taxonomy/visual/typography pass | **Done** — `brandzy-production-deploy-04`, operation `a073d7af-f494-4766-8f19-e5c8251b2151`, published at `2026-12-28T16:31:28.064Z` (deployed commit `2b5f1c6`) |
| `node scripts/scan-secrets.mjs` (from repo root) | See deployment record / final check |
| Visual inspection of screenshots at 390, 768, 1024, 1440, 1920 widths | Completed for key local pages/sections; live layout checked by production browser suite |

Browser verification covered all 12 routes at 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080: heading structure, no horizontal overflow, Manrope font loaded, images loaded, official masthead/footer logo, no hidden reveal content, no console/page/network errors. It also covered the approved-palette-only CSS scan, 14 matching design tokens, closing feature colour, internal links/hash targets, skip link, desktop services dropdown keyboard behaviour, mobile drawer focus/scroll/lock, direct route load and refresh, service filters (12 total / 5 Available / 2 Ready · Key Pending / 5 Planned), contact validation/storage/duplicate handling, server headers and API validation, and a local cross-origin iframe harness.

Motion checks (14 checks added in the motion pass; total then 80/80) cover page transition and ambient blue/cyan glow, contour draws, desktop pointer glow, button hover/focus glow, index hover accent/arrow/status, feature hover zoom/frame glow/link visibility, routing/history across page transitions, normal-motion overflow at all five widths, reduced-motion state and navigation, console errors, touch pointer behaviour and tap navigation. All 66 original checks still pass.

Service-order checks (9 new browser checks added in the service-order pass) cover the canonical registry order (01–12), unique IDs/numbers/routes, exact names and availability labels, all 12 service URLs direct, all 12 mega-menu links, two balanced menu columns with identical typography/spacing/dividers/status conventions, homepage index, services overview, footer links, mobile drawer order and mega-menu/overview parity. Three Node tests cover the registry sequence, metadata and route mapping plus one-to-one detail records. Before/after motion media remains in `docs/audit/motion/` with details in [`BRANDZY_MOTION_AUDIT.md`](BRANDZY_MOTION_AUDIT.md).

Contact-integration checks (10 new browser checks; total 99/99 local) cover exact four-column links in the footer, Contact page, The Next Edition and mobile drawer; four-column footer alignment; desktop Contact navigation and Let's Talk CTA; mobile Let's Talk CTA; email-delivery disclosure in the form and success state; and no claim that an email was sent. Two new Node tests cover the central contact config and scan editorial source for conflicting contact values. WhatsApp and Instagram HTTP destinations were checked with `curl` (302 and 200); full audit in [`BRANDZY_CONTACT_AUDIT.md`](BRANDZY_CONTACT_AUDIT.md).

Production deployment checks (29/29 on 2026-12-28; prior 56/56 on 2026-12-24) are listed in [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md) §5. The 2026-12-28 live suite covers the HTTPS URL, headers/CSP/compression/caching/404s/API, byte-identical new JS/CSS bundles, 9 primary routes + 12 services + 162 type routes HTTP 200, 55-load responsive sweep at five widths, full expanded hierarchy on all 12 service pages (40 categories, 162 types, 324 offerings), all 162 type pages in the browser, interactions, mega-menu/mobile drawer, verified contacts, production D1 form submission and duplicate handling, and draft `noindex` Privacy/Terms. The exact-Wix-origin iframe harness was verified in the prior 56/56 suite and locally in the 130-check suite, not re-run against the new production build.

Iframe harness results:

- App loads inside the cross-origin frame under CSP `frame-ancestors`.
- No `X-Frame-Options` header.
- Height messages use only `{ type, version, height }` and the exact parent origin; no wildcard target, no inbound message handling.
- Iframe height matches content (no nested scrollbar) at 1440 and after a 390px resize.
- In-frame navigation works without changing the parent URL.
- Height updates after route change; direct route and refresh work inside the frame.
- Contact form works inside the frame.

---

## 3. Not verified / current limitations

- **The 2026-12-28 taxonomy pass, re-audit, visual/typography overhaul, expanded hierarchy display and interaction polish are deployed.** Production runs commit `2b5f1c6` (`brandzy-production-deploy-04`, published `2026-12-28T16:31:28.064Z`). Preview and production live suites passed 29/29 each; local suite 130/130 and local iframe harness passed.
- **Not tested inside the live Wix editor.** The production URL was tested in an iframe harness on the exact origin `https://smartyadnan686.wixsite.com`; the Wix site was not modified, and the embed has not been added or published in the live Wix editor. That separate integration requires approval and live verification at all five widths.
- **Live and published on Freebuff Sites.** Production URL: `https://brandzy-owdhuw.freebuff.site` (site ID `c8d45489-0cd1-4d96-8382-1bd84f276bcf`). No custom domain is configured; see [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md).
- **Brevo is not configured.** In production, leads are stored in D1 and `/api/health` reports `email: "not_configured"`. Live Brevo delivery was not tested; mock-transport tests pass. The enquiry form and success state disclose that email delivery is not configured and never claim an email was sent.
- **Instagram destination.** Verified from the official Brandzy Wix site as `https://www.instagram.com/brandzy_marketingagency/` and returned HTTP 200.
- **Mail and phone handoff.** Automated checks verify the exact `mailto:brandzy26@gmail.com` and `tel:+919573749378` links and schemes, but headless Edge cannot open a local mail client or place a call. WhatsApp redirected correctly to `api.whatsapp.com/send` with the confirmed number; Instagram profile returned HTTP 200.
- **Legal pages are drafts.** Privacy and Terms are marked `noindex` and need owner/legal review, entity details and governing law before publication.
- **No real portfolio or testimonials.** Our Work remains an honest empty state. Featured Stories are explicitly labelled service features. Do not seed invented clients, results or statistics.
- **Editorial imagery.** The seven still-life images are original generated art for this issue, not client or studio photography; replace files in `public/editorial/` if approved photography is supplied. Existing favicons/PWA icons remain; they are not the masthead logo.
- **Supplied WebP URL.** It resolves to a 1366×720 Wix page screenshot, not a logo; the supplied PNG is the official asset in use.
- **Lead storage and admin.** Production uses the D1 `leads` table; the optional Node server still uses a single-instance JSON store. There is no leads admin UI. Two QA verification leads remain in production D1.

---

## 4. Remaining manual actions after standalone deployment

1. **Standalone deployment is done.** Live at `https://brandzy-owdhuw.freebuff.site`; commands and environment details are in [`BRANDZY_DEPLOYMENT.md`](BRANDZY_DEPLOYMENT.md).
2. **Add the Wix embed (requires approval).** In the official Wix site `https://smartyadnan686.wixsite.com/brandzy`, add an Embed a Site / HTML iframe pointing to the production URL and apply the height-message listener from `editorial/README.md` §5 if the host supports it. Do not modify or publish the Wix site in this task.
3. **Test live on Wix.** Check 390, 768, 1024, 1440 and 1920 widths, navigation, refresh, fonts/images, no nested scrollbar, contact submission, blue closing feature, console and network. Do not claim live Wix compatibility before this passes.
4. **Optional Brevo configuration (requires approval).** Set Worker secrets and send a real test enquiry; verify `/api/health` reports `configured`.
5. **Custom domain (requires approval).** Connect the domain in Freebuff Sites, add the platform-provided DNS records, rebuild with the new `VITE_SITE_URL` and redeploy; see deployment doc §7.
6. **Legal review and QA leads.** Complete legal review of draft Privacy/Terms and decide whether to remove the three known QA leads from production D1.

No change was made to `main`, PR #1 was not merged, and the Wix site and Talos site were not touched.
