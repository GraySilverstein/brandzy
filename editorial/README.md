# Brandzy — Editorial Magazine App

A complete, portable React + Vite + TypeScript application for Brandzy. It can run as a standalone website and can be embedded in a Wix host page through an HTTPS iframe.

**Status (2026-12-28, production deployment):** The production build is live on Freebuff Sites at **https://brandzy-owdhuw.freebuff.site** (site ID `c8d45489-0cd1-4d96-8382-1bd84f276bcf`) at commit `2b5f1c6f70f6659373c63fc290021b5a7ef22f41`. Production deployment `brandzy-production-deploy-04` (operation `a073d7af-f494-4766-8f19-e5c8251b2151`) completed at `2026-12-28T16:31:28.076Z`; the environment is published and the live HTML serves the new bundles (`assets/index-CUxa1rTQ.js`, `assets/index-28foUrQh.css`). It passed **29/29 live production checks** and **29/29 live preview checks** on 2026-12-28, after local checks (`npm test` 18/18, `node scripts/verify-ui.mjs` 130/130, clean production build). **It has not been embedded and tested inside the live Wix editor yet.** Wix integration is handled separately. Brevo email delivery is not configured; enquiries are stored in D1 and the form discloses this. Privacy and Terms remain draft `noindex` pages. See [`docs/BRANDZY_DEPLOYMENT.md`](../docs/BRANDZY_DEPLOYMENT.md), “Verified”, and “Wix embedding” below.

**Deployed implementation on `wix-headless`:** adds an exhaustive 162-type service taxonomy across the 12 services (from the 28 December 2026 reference re-audit), a visual asset and typography overhaul, an expanded-by-default service hierarchy (all categories and 162 type names visible on load), a stronger six-colour Brandzy palette presence, a typography/contrast pass, and an interaction/typography polish pass (visible hover, focus, pressed states and readable subtext). See [`docs/BRANDZY_SERVICE_TAXONOMY.md`](../docs/BRANDZY_SERVICE_TAXONOMY.md), [`docs/BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](../docs/BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`docs/BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](../docs/BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md), [`docs/BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`](../docs/BRANDZY_SERVICE_HIERARCHY_DISPLAY.md), [`docs/BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`](../docs/BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md) and [`docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](../docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md).

---

## 1. What is included

- React 19, Vite 6, TypeScript, vanilla CSS with design tokens, Framer Motion.
- Self-hosted Manrope variable font. App code makes no external font, image or script requests. In production, Freebuff Sites injects a Cloudflare Web Analytics beacon at its edge; CSP allows only its exact script and report hosts.
- No browser storage, cookies, Wix SDK or top-level-window assumptions.
- Routes:
  - `/` — editorial homepage: masthead + issue label, cover-story hero, Editor's Note, The Index, Behind the Work, Featured Stories, The Journal, The Next Edition (blue closing contact feature with four contact links), The Colophon (magazine footer with four-column contact band).
  - `/about`, `/services`, `/our-work`, `/resources`, `/resources/:slug`, `/contact`.
  - `/services/:slug` — editorial detail page for all 12 services with honest status labels, deliverables, process, limits, an expandable taxonomy of categories and types, and an inline enquiry form.
  - `/services/:slug/:typeId` — page for each of the 162 service types: offerings, sibling types, related types, related services, inherited availability, source label (`Reference sub-service` or `Brandzy addition`) and a preselected enquiry form.
  - `/privacy-policy`, `/terms-of-service` — draft legal pages marked `noindex`.
  - catch-all 404 page.
- Canonical service registry: `shared/service-registry.mjs` is the single source of truth for service IDs, order (01–12), display names, routes, availability labels, summaries and accents, and it now carries the 162-type taxonomy. The extracted reference baseline lives in `shared/reference-inventory.mjs`. Taxonomy data lives in `shared/taxonomy-reference.mjs` (reference-based services: 104 reference-sourced type entries, including 8 platforms under Social, plus 2 reference names mapped as links to dedicated services 09 and 12) and `shared/taxonomy-brandzy.mjs` (58 Brandzy-authored types, including the Brandzy-defined Performance Marketing service), validated by `shared/service-taxonomy.mjs`. Every type records `source` (`reference` or `brandzy`) and `detailSource` (`expanded` or `brandzy`); every category records `source` (`expanded` or `brandzy`). The services mega-menu (two balanced columns, 01–06 and 07–12), homepage The Index, Services overview, service detail taxonomy, type pages (`/services/:slug/:typeId`), footer service links, mobile drawer, related-service cards, sitemap order, enquiry form options and server validation all derive from this registry. Every type inherits the availability of its parent service. Existing service URLs are unchanged. Long-form detail copy lives in `src/content/services.json`, keyed by stable service ID.
- Central contact configuration: `shared/contact-config.mjs` is the single source for email `brandzy26@gmail.com`, phone `+91 9573749378`, WhatsApp `https://wa.me/919573749378`, Instagram and the four footer columns **INQUIRIES / CONNECT / STUDIO / REACH OUT**. The footer, Contact page, The Next Edition, mobile drawer and enquiry form disclosure all use `ContactGrid` / this config.
- The footer keeps its brand and navigation columns and adds the four-column contact band with editorial dividers and spacing.
- The enquiry form reads `/api/health` and discloses when email delivery is not configured. It never claims an email was sent; without Brevo credentials it states that enquiries are stored for manual review and provides direct email and WhatsApp links.
- All 12 service statuses are preserved:
  - Available: SEO, Analytics and Reporting, Content Marketing, Branding and Creative Design, Website Design and Development.
  - Ready · Key Pending: Social Media Marketing, Performance Marketing.
  - Planned: Affiliate Marketing, Video Marketing, Email Marketing, Search Engine Marketing, Influencer Marketing.
- No invented testimonials, clients, projects, results or statistics. Our Work shows an honest empty state. Featured Stories are labelled service features, not client case studies.
- Official Brandzy logo PNG (`public/brand/brandzy-logo-official.png`, byte-identical to the supplied original, 1552×1013) used on `#050505` with `mix-blend-mode: lighten`. No crop, redraw or recolour.
- Seven original editorial still-life images in `public/editorial/` for the cover, process, service files and journal. No text, logos, people or client work are depicted.
- SPA fallback server (`server/index.mjs`) and portable contact API (`server/contact-service.mjs`) with:
  - shared client/server validation (`shared/lead-validation.mjs`),
  - honeypot and impossible-speed bot checks,
  - duplicate protection (15-minute window),
  - per-email rate limit (5 enquiries per 10 minutes),
  - JSON lead storage on disk,
  - optional Brevo acknowledgement + internal notification.
- Iframe embed support:
  - `frame-ancestors` CSP (no `X-Frame-Options`),
  - cross-origin `postMessage` height reporting only to exact allowlisted parent origins; no wildcard, no inbound message trust,
  - responsive layout using the iframe's own width, with container queries for cards,
  - no page scroll hijacking or fixed page heights,
  - strict SPA fallback for direct routes and refresh.
- Deployment files: `deploy.json` (Freebuff Sites manifest, at repository root), `worker/index.mjs` (production Worker for static assets, SPA fallback and contact API/D1), `scripts/build-worker.mjs`, `public/_headers`, `public/_redirects`, `public/robots.txt`, `public/sitemap.xml`, `.env.example`.
- Production hosting: Freebuff Sites (Cloudflare Workers + static assets + D1 binding `DB`). See [`docs/BRANDZY_DEPLOYMENT.md`](../docs/BRANDZY_DEPLOYMENT.md) for site ID, URLs, deploy commands, verification results and limitations.

### Design tokens and brand identity

All colours are declared once in `src/styles/tokens.css`:

- Brand: primary blue `#0062F5`, secondary cyan `#009BF9`, green `#2AB625`, yellow `#FDC503`, orange `#FD7303`, red `#F92514`.
- Surfaces: background `#050505`, raised `#0D0D0D`, elevated `#171717` and `#202020`.
- Text: primary `#F5F5F5`, secondary `#A3A3A3`, muted `#737373`.
- Borders: `#292929`.

Blue is the dominant accent. Cyan is secondary. Green, yellow, orange and red appear throughout in deliberate roles: service accents (01 blue, 02 green, 03 cyan, 04 orange, 05 digital blue-green, 06 yellow, 07 red, 08 green, 09 orange, 10 cyan, 11 blue, 12 yellow), status dots, the six-colour ribbon on the Services page and footer, light paper spreads, prism contour lines, the blue Behind the Work quote block and form errors. Blue remains the most used brand token in the built CSS. The Next Edition closing feature uses `#0062F5` with `#F5F5F5` text.

Secondary text now uses `--text-muted` (`#A3A3A3`) instead of `--text-dim` (`#737373`) for readable contrast on dark surfaces. `src/styles/enhancements.css` (loaded after `global.css`) carries the taxonomy layouts, paper spreads and typography increases: body 16–18px, service summaries 16px, type and offering descriptions 16px, nav and buttons 14–16px, captions and metadata 12–13px, with white text on artwork moved onto dark chips.

The official logo source `https://static.wixstatic.com/media/309992_9f03eb70458a482092638ea28a545678~mv2.png` is copied unchanged to `public/brand/brandzy-logo-official.png`. The supplied WebP URL resolves to a Wix page screenshot, not a logo, so it is not used. The PNG is placed on `#050505` with `mix-blend-mode: lighten`; original proportions and colours are preserved.

Typography is Manrope only, self-hosted through `@fontsource-variable/manrope`. Motion system: Framer Motion page transitions (380ms fade/rise), IntersectionObserver one-shot editorial reveals and staggered groups, CSS radial blue/cyan ambient glow, desktop-only pointer light on selected hero/editorial sections, restrained hover/focus micro-interactions and a full `prefers-reduced-motion` fallback. See [`docs/BRANDZY_DESIGN_AUDIT.md`](../docs/BRANDZY_DESIGN_AUDIT.md) and [`docs/BRANDZY_MOTION_AUDIT.md`](../docs/BRANDZY_MOTION_AUDIT.md) for audits, before/after screenshots and recordings.

---

## 2. Local development

```bash
cd editorial
npm install
```

Terminal 1 — contact API for Vite's `/api` proxy (default proxy target `127.0.0.1:8787`):

```bash
PORT=8787 HOST=127.0.0.1 LEAD_STORE_PATH=./data/dev-leads.json node server/index.mjs
```

Terminal 2 — Vite dev server:

```bash
npm run dev
```

Open `http://127.0.0.1:5173`.

Production build and local production-style start:

```bash
npm run build
HOST=127.0.0.1 PORT=4173 node server/index.mjs
```

Open `http://127.0.0.1:4173`.

`npm run build` runs `tsc --noEmit` then `vite build`. Fonts are emitted as files (`assetsInlineLimit: 0`) so the strict `font-src 'self'` CSP needs no `data:` allowance.

---

## 3. Environment variables

Browser variables are baked in at build time. Server variables are read at runtime.

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_SITE_URL` | Build | Public app URL used for canonical, Open Graph and Twitter URLs. |
| `VITE_BASE_PATH` | Build | Subpath hosting, e.g. `/brandzy/`. Default `/`. |
| `VITE_WIX_PARENT_ORIGINS` | Build | Comma-separated exact parent origin(s) allowed to receive iframe height messages. Must be `https://` in production. Never `*`. |
| `VITE_CONTACT_ENDPOINT` | Build | Contact API URL. Default same-origin `/api/enquiry`. Add cross-origin endpoints to CSP `connect-src` and server `CORS_ORIGINS`. |
| `HOST` / `PORT` | Server | Bind address and port. Default `127.0.0.1:4173`. Set `HOST=0.0.0.0` only on a container platform. |
| `FRAME_ANCESTORS` | Server | CSP `frame-ancestors` value. Set exact Wix/custom-domain origin(s). Never `*`. |
| `CSP_CONNECT_SRC` | Server | Extra `connect-src` origins for a cross-origin contact endpoint. |
| `FORCE_HTTPS` | Server | `1` redirects HTTP to HTTPS when behind a TLS proxy that sets `X-Forwarded-Proto`. |
| `ENABLE_HSTS` | Server | `1` adds `Strict-Transport-Security`. Enable only on HTTPS. |
| `LEAD_STORE_PATH` | Server | Persistent JSON lead store. Default `./data/leads.json`. |
| `CORS_ORIGINS` | Server | Comma-separated exact browser origins allowed to POST `/api/enquiry`. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, `BREVO_SENDER_NAME` | Server | Optional Brevo transactional email. Without them, leads are still stored and statuses are recorded as `skipped_not_configured`. |

See `.env.example`.

---

## 4. Production deployment

### Requirement: HTTPS

The app must be served over HTTPS in production. Use the HTTPS endpoint of a platform (with managed TLS) or a TLS-terminating reverse proxy in front of the Node server. All assets are local; the app makes no mixed-content requests. Do not expose the contact server directly over plain HTTP on the public internet.

### Option A — Node server (recommended; includes contact API)

The server serves `dist/`, SPA fallback routes, security headers and `/api/enquiry`.

```bash
npm ci
npm run build
NODE_ENV=production \
HOST=0.0.0.0 PORT=4173 \
VITE_SITE_URL=https://your-app.example.com \
FRAME_ANCESTORS="'self' https://your-site.wixsite.com" \
FORCE_HTTPS=1 ENABLE_HSTS=1 \
LEAD_STORE_PATH=/var/lib/brandzy/leads.json \
BREVO_API_KEY=... BREVO_SENDER_EMAIL=... BREVO_INTERNAL_EMAIL=... \
node server/index.mjs
```

Notes:

- `VITE_SITE_URL` is build-time: set it when running `npm run build`, not only at server start.
- Put the server behind HTTPS and forward `X-Forwarded-Proto: https`.
- `LEAD_STORE_PATH` must be on a persistent disk/volume. The JSON store is suitable for one server instance. For multiple instances or higher volume, replace `createContactService` storage with a database.
- `FRAME_ANCESTORS` and `VITE_WIX_PARENT_ORIGINS` must refer to the same exact host origin(s).
- Health check: `GET /api/health` returns `{ ok, service, email: "configured" | "not_configured" }`.
- No `X-Frame-Options` header is sent. CSP `frame-ancestors` is configured with `FRAME_ANCESTORS`.
- The server binds `127.0.0.1` by default. Set `HOST=0.0.0.0` only when the platform requires it.

### Option B — Static hosting (Netlify / Cloudflare Pages pattern)

`public/_headers` and `public/_redirects` are copied into `dist/`.

1. Build with `VITE_SITE_URL`, `VITE_CONTACT_ENDPOINT` (if the contact API is on another origin) and optional `VITE_BASE_PATH`.
2. Edit `dist/_headers` (and the source `public/_headers`) so `frame-ancestors` lists only the exact Wix/custom-domain origin(s). Add the contact API origin to `connect-src` if it is cross-origin.
3. Ensure SPA fallback `/* /index.html 200` is active (`_redirects` covers Netlify and Cloudflare Pages).
4. Deploy the contact API separately (or use the Node server as the deploy target) and set `CORS_ORIGINS` on it to the app origin if it is cross-origin. Never put secrets in browser code.
5. Confirm HTTPS, headers and deep-route refresh after deploy.

This deployment uses **Freebuff Sites** (Option C): `editorial/worker/index.mjs` serves `editorial/dist` and the `/api/health` + `/api/enquiry` routes, with enquiries in D1. Build and deploy from `editorial/`:

```bash
VITE_SITE_URL="https://brandzy-owdhuw.freebuff.site" \
VITE_WIX_PARENT_ORIGINS="https://smartyadnan686.wixsite.com" \
npm run build:deploy
```

Use the Freebuff Sites tool with site ID `c8d45489-0cd1-4d96-8382-1bd84f276bcf`, `manifestPath: "brandzy/deploy.json"`, and a new `requestId`. Optional Brevo credentials are Worker secrets (`BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, `BREVO_SENDER_NAME`); never commit them. Full deployment record: [`docs/BRANDZY_DEPLOYMENT.md`](../docs/BRANDZY_DEPLOYMENT.md).

This repository does not include an untested Vercel config. If using Vercel, recreate the same CSP, header and rewrite rules there and verify them.

### SEO and legal notes

- Set `VITE_SITE_URL` for canonical/OG URLs. Runtime meta tags update title, description, canonical and social tags per route.
- Update `public/robots.txt` and `public/sitemap.xml` if the final domain is not `https://brandzy.ai`.
- Privacy and Terms routes currently contain draft copy, are marked `noindex`, and require owner/legal review before launch. Add real legal entity details and governing law before removing the draft notice.
- The contact server has no admin UI. Leads are stored in `LEAD_STORE_PATH`; without Brevo credentials, no email is sent.

---

## 5. Wix embedding

Wix acts only as an embedding host. The app does not use Wix SDKs, Wix storage, Wix member sessions or Wix internal APIs.

### Exact parent origin

Set the intended host origin, for example:

- Wix site address: `https://your-site.wixsite.com`
- Custom domain connected to Wix: `https://www.your-domain.com`

Do not use `*`. If both are used, list both comma-separated in `VITE_WIX_PARENT_ORIGINS` and space-separated in `FRAME_ANCESTORS`.

Rebuild the app after changing `VITE_WIX_PARENT_ORIGINS`:

```bash
VITE_WIX_PARENT_ORIGINS="https://your-site.wixsite.com" \
VITE_SITE_URL="https://brandzy-app.example.com" \
npm run build
```

Server CSP example:

```bash
FRAME_ANCESTORS="'self' https://your-site.wixsite.com" node server/index.mjs
```

The response must keep `frame-ancestors` and must not add `X-Frame-Options`.

### Adding the app in Wix

Use the host's **Embed a Site** (or HTML iframe element, depending on what is available in the Wix editor) and point it to the deployed HTTPS app URL.

- The app measures its own content height and sends only:
  `{ type: "brandzy:embed:height", version: 1, height: <clamped 320–20000> }`
  to the exact origins in `VITE_WIX_PARENT_ORIGINS`. It sends no cookies, tokens or form data.
- If the Wix element supports custom message handling (for example an HTML iframe element with Velo), resize it on height messages:

```js
$w("#html1").onMessage((event) => {
  const data = event.data;
  if (!data || data.type !== "brandzy:embed:height" || data.version !== 1) return;
  const height = Number(data.height);
  if (!Number.isFinite(height)) return;
  $w("#html1").height = Math.min(20000, Math.max(320, Math.ceil(height)));
});
```

- Wix Harmony has limited custom-code support and may not expose Velo page messaging. If the host cannot auto-resize from the height message, use the element's auto-height option if present; otherwise set a sufficient fixed height and test the result. A fixed iframe shorter than the app creates a nested scrollbar, which fails the embedding requirement.
- Keep the element width at 100% and avoid fixing the app to a top-level viewport height.
- If your Wix editor offers only a URL embed without message handling, check whether it supports auto-height. If neither is available, report that Wix Harmony limitation and use a different Wix embed method.

### Live Wix verification status

The production URL is live at `https://brandzy-owdhuw.freebuff.site`. Its CSP `frame-ancestors` lists the exact official Wix origin `https://smartyadnan686.wixsite.com`, and a route-intercepted iframe harness at that exact origin verified frame loading, height messaging, no nested scrollbar at 1440 and 390 widths, and in-frame navigation/contact routing. The Wix site was **not modified**, and the embed has **not** been added or published in the live Wix editor. Complete that separate integration with approval and test the live page at all five widths before claiming live Wix compatibility.

Remaining manual actions after standalone deployment:

1. Deploy is complete: production URL `https://brandzy-owdhuw.freebuff.site` (Freebuff Sites).
2. In the official Wix site `https://smartyadnan686.wixsite.com/brandzy`, add an **Embed a Site** / HTML iframe pointing to the production HTTPS URL and apply the height handshake if the host allows it. Do not modify or publish the Wix site without owner approval.
3. Open the live Wix page and check at 390, 768, 1024, 1440 and 1920 widths: no nested scrollbar, navigation, refresh, fonts, images, contact form, blue closing section, console and network errors.
4. Configure optional Brevo Worker secrets and send a real test enquiry if approved.
5. Connect a custom domain (and update DNS) only with owner approval; steps are in [`docs/BRANDZY_DEPLOYMENT.md`](../docs/BRANDZY_DEPLOYMENT.md) §7.
6. Record the actual published Wix page URL and results in the release report. Until then, describe the app as “live standalone; verified in a production iframe harness on the exact Wix origin; not yet embedded in the live Wix editor”.

---

## 6. Verification

### Automated checks run in this pass

```bash
# Taxonomy, typography and colour pass (2026-12-28, deployed at commit 2b5f1c6)
npm run build       # tsc --noEmit + vite build — passed
npm test            # node --test tests/*.test.mjs — 18/18 passed
VITE_WIX_PARENT_ORIGINS="http://127.0.0.1:4180" npm run build
node scripts/verify-ui.mjs   # local Edge via playwright-core — 130/130 passed

# Production deployment (2026-12-28, commit 2b5f1c6, deploy requestId brandzy-production-deploy-04)
VITE_SITE_URL="https://brandzy-owdhuw.freebuff.site" \
  VITE_WIX_PARENT_ORIGINS="https://smartyadnan686.wixsite.com" \
  npm run build:deploy      # production build + Worker bundle — passed
# Live preview suite against https://brandzy-owdhuw-preview.freebuff.site — 29/29 passed
# Live production suite against https://brandzy-owdhuw.freebuff.site — 29/29 passed
# Previous production deployment (2026-12-24, commit e5696a8) — 56/56 live checks passed
```

The 2026-12-28 live suite is recorded in [`docs/BRANDZY_DEPLOYMENT.md`](../docs/BRANDZY_DEPLOYMENT.md) §5: HTTPS/headers/CSP/cache/MIME/404/API, byte-identical new JS/CSS bundles, 9 primary routes + 12 services + 162 type routes HTTP 200, 55-load responsive sweep at 390/768/1024/1440/1920, all 12 expanded service hierarchies (40 categories, 162 types, 324 offerings), all 162 type pages in the browser, all key hover/focus/pressed interactions, mega-menu and mobile drawer, contact links and externally checked WhatsApp/Instagram, live form validation/storage/disclosure/duplicate against production D1, and draft `noindex` Privacy/Terms. The exact-Wix-origin iframe harness was verified in the prior 56/56 suite and locally in the 130-check suite; it was not re-run against the new production build.

`scripts/verify-ui.mjs` expects:

- the production preview server at `http://127.0.0.1:4173` with the local test parent origin in `FRAME_ANCESTORS`,
- a build made with `VITE_WIX_PARENT_ORIGINS=http://127.0.0.1:4180` for the iframe checks,
- Microsoft Edge at `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` (change `EDGE` in the script if yours differs).

What the browser check covered:

- 12 routes at 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080: single H1, expected heading, no horizontal overflow, Manrope loaded, all images loaded, official masthead and colophon logo present, no hidden scroll reveals, no console/page/network errors.
- Built CSS uses only the approved 14-colour palette; all 14 design tokens match the approved values; The Next Edition uses `rgb(0, 98, 245)` with `rgb(245, 245, 245)` text.
- Internal-link audit: 23 unique destinations resolve, and all in-page hash targets exist.
- Motion: page transition and ambient blue/cyan cover/closing glows active; contour lines draw once; desktop pointer glow follows the pointer and stays non-interactive; button hover and keyboard focus glow; service index hover accent/arrow; featured story hover zoom/glow/link visibility; routing and browser history survive page transitions; normal-motion overflow checks at all five widths.
- Reduced motion: no pending reveals, no ambient drift, no contour draw class, no image transform, no pointer glow, no page-transition wrapper; navigation remains immediate.
- Touch: coarse-pointer context skips pointer glow; tap opens the mobile menu and navigates to About.
- Canonical service order: registry has 12 unique IDs, numbers and routes; numbers run 01–12 with no gaps or duplicates; names, statuses and descriptions match the canonical list. All 12 service URLs resolve directly with the correct name, number, status and metadata. All 12 mega-menu links open the matching service page. The two mega-menu columns (01–06 and 07–12) have identical label, link, divider and status conventions and a shared fixed status column. Homepage The Index, Services overview, footer service links and the mobile drawer follow the same registry order.
- Skip link keyboard focus, services dropdown (open, Escape, arrow keys, canonical two-column order, navigation), About navigation, direct load and refresh on service and journal URLs.
- Service catalogue filters: all 12, 5 Available, 2 Ready · Key Pending, 5 Planned.
- Mobile drawer: focus moves inside, scroll locks, 12 service links in canonical order, four contact links in exact order, Escape restores scroll/focus, link navigation closes it and the Let's Talk CTA opens `/contact`.
- Contact details: footer, Contact page, The Next Edition and mobile drawer all show the exact four contact columns from the central config; the footer keeps four columns on one row at desktop width; desktop Contact navigation and Let's Talk CTA open the Contact page.
- Contact: client validation blocks empty submit with no API call; the form and success state disclose that email delivery is not configured without claiming an email was sent; valid submit stores a lead; duplicate submit returns already-received and does not add another lead; query and service-page preselection; honeypot off-screen/untabbable.
- Server: CSP headers, no `X-Frame-Options`, SPA fallback, 404 for missing assets, API validation, content-type rejection, health status.
- Local cross-origin iframe harness: CSP framing allowed for the exact origin; fonts, images, no overflow; height messages with exact origin; iframe resized to content so no nested scrollbar; navigation works without moving the parent URL; height updates after route change; 390px iframe resize; direct route + refresh; contact form submission inside the iframe.
- Taxonomy pass (18 new checks, total 117/117): mega-menu progressive type disclosure, one open service, 19 SEO and 35 Analytics types, Enter/Space toggles; all 12 overview cards expand and collapse; all canonical type links on the overview with no duplicates; mobile drawer type accordion; all 12 service pages show canonical categories, types, inherited availability, valid anchors and working category/type accordions; keyboard category and type accordions; all canonical type routes return 200 on direct load; one type page per service with offerings, sibling links, related cards, related services, breadcrumb, inherited status, preselected form and CTA; unknown type 404; 390px type page overflow; readability audit on 8 routes at 1440 and 390 (minimum sizes, 4.5:1 contrast, paragraph sizes, body 16px); six-colour ribbon, all six accents on cards, paper spreads, blue quote block, nav underline and blue-dominant built CSS.
- Exhaustive reference re-audit pass (4 new checks, total 121/121): mega-menu reveals all 15 SEM entries and all 21 Social entries including 8 platforms, one service at a time; Search Engine Marketing page shows all 15 chart entries; Social Media Marketing page lists all 15 reference names (13 types + 2 mapped dedicated-service links) and all 8 platforms; the 15th SEM entry (Voice Search Advertising) is marked as a Brandzy addition and inherits Planned status. Type-page checks also verify the category in the breadcrumb and the source label; route count and overview count use the 162-type registry.
- Visual review screenshots were taken at 390, 768, 1024, 1440 and 1920 widths for key pages/sections. The audit screenshots are stored in `docs/audit/` and embedded in `docs/BRANDZY_DESIGN_AUDIT.md`. Motion before/after screenshots and silent WebM recordings are in `docs/audit/motion/` and described in `docs/BRANDZY_MOTION_AUDIT.md`. Taxonomy before/after screenshots are in `docs/screenshots/taxonomy/` and described in `docs/BRANDZY_TAXONOMY_UPGRADE_REPORT.md`. Browser screenshots and recordings are not a substitute for live Wix verification.

### What was not verified

- **Actual embedding inside the live official Wix page.** The production URL was tested in an exact-Wix-origin iframe harness, but the Wix editor/site was not modified and no live embedded page was published or tested.
- **Brevo delivery.** Credentials are not configured. The D1 stored-lead path and skipped email status were verified on production (including valid and duplicate submissions); live email sending was tested only against a mocked transport in unit tests. The form discloses this limitation and does not claim an email was sent.
- **Custom domain.** Only the Freebuff subdomain is live; no DNS or custom domain was changed.
- **Instagram profile URL.** Verified from the official Brandzy Wix site and set to `https://www.instagram.com/brandzy_marketingagency/`; the profile URL returned HTTP 200.
- **Mail and phone handoff.** Automated checks verify the exact `mailto:` and `tel:` links and schemes, but headless Edge cannot open a local mail client or place a call. WhatsApp redirected correctly and the verified Instagram profile returned HTTP 200.
- **Legal copy.** Privacy and Terms remain drafts for owner/legal review.
- **Real portfolio, testimonials or client results.** None exist in the repository, and none were invented.
- **Editorial imagery.** The seven still-life images are original generated art for this issue, not client or studio photography. Replace the files in `public/editorial/` if approved photography is supplied.
- **Favicons/PWA icons.** Existing icon files remain in `public/brand/`; they are not used as the masthead or colophon logo.

---

## 7. Project structure

```text
editorial/
  src/
    components/    Masthead, Footer, ClosingFeature, EnquiryForm, EditorialArt, ContourLines, Reveal, RevealGroup, icons, status pills
      content/       site.json, services.json (long-form service copy), resources.json + typed helpers
  lib/           contact client, iframe height messaging, SEO metadata, error boundary, reveal observer, pointer glow
  pages/         Home, About, Services, ServiceDetail, ServiceType, OurWork, Resources, ResourceDetail, Contact, Legal, NotFound
  styles/        tokens.css + global.css (layout, components, responsive, container queries) + enhancements.css (taxonomy, paper spreads, typography and colour pass)
  server/          index.mjs (local/self-host static + API), contact-service.mjs (validation/dupe/rate limit/store/Brevo)
  worker/          index.mjs (production Freebuff Sites Worker: assets, SPA fallback, API, D1, Brevo)
  shared/          service-registry.mjs (canonical services + taxonomy), taxonomy-reference.mjs, taxonomy-brandzy.mjs, service-taxonomy.mjs, contact-config.mjs (central contact details), lead-validation.mjs + typings
  public/          brand logos/icons, editorial art, _headers, _redirects, robots.txt, sitemap.xml, manifest
  tests/           contact.test.mjs, services.test.mjs (Node test runner)
  scripts/         verify-ui.mjs (117 local checks), capture-screenshots.mjs, build-worker.mjs
  .env.example
```

Repository docs live in `../docs/`: deployment record (`BRANDZY_DEPLOYMENT.md`), contact audit (`BRANDZY_CONTACT_AUDIT.md`), design audit (`BRANDZY_DESIGN_AUDIT.md`), motion audit (`BRANDZY_MOTION_AUDIT.md`), service taxonomy (`BRANDZY_SERVICE_TAXONOMY.md`), taxonomy upgrade report (`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`), and before/after media in `../docs/audit/`, `../docs/audit/motion/` and `../docs/screenshots/taxonomy/`.

Brand source assets remain in `../brand-assets/`; the app uses the official logo copy in `public/brand/brandzy-logo-official.png` and original editorial art in `public/editorial/`. Design audit: [`docs/BRANDZY_DESIGN_AUDIT.md`](../docs/BRANDZY_DESIGN_AUDIT.md). Motion audit: [`docs/BRANDZY_MOTION_AUDIT.md`](../docs/BRANDZY_MOTION_AUDIT.md).
