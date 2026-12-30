# Brandzy Production Deployment — Freebuff Sites

**Date:** 2026-12-24 (first deployment record); updated 2026-12-28 (production redeployment)
**Branch:** `wix-headless`
**Previous checkpoint:** `production-checkpoint-2026-12-28` at `e5696a8` (previous production release; rollback tag)
**Status:** Live and published on Freebuff Sites at commit `2b5f1c6f70f6659373c63fc290021b5a7ef22f41`

> **Deployed 2026-12-28:** the exhaustive 162-type service taxonomy, typography and brand colour pass, expanded-by-default hierarchy and interaction/typography polish are live at https://brandzy-owdhuw.freebuff.site. Local checks passed (`npm test` 18/18, `node scripts/verify-ui.mjs` 130/130, clean build); preview live suite 29/29; production live suite 29/29. Production deployment `brandzy-production-deploy-04` (operation `a073d7af-f494-4766-8f19-e5c8251b2151`) succeeded at `2026-12-28T16:31:28.076Z` and the site is published. Brevo email delivery is still not configured; Privacy and Terms are still draft `noindex` pages. See [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md), [`BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`](BRANDZY_SERVICE_HIERARCHY_DISPLAY.md), [`BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`](BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md) and [`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](BRANDZY_TAXONOMY_UPGRADE_REPORT.md).

---

## 1. Production URLs and hosting identity

| Item | Value |
| --- | --- |
| Public production URL | https://brandzy-owdhuw.freebuff.site |
| Preview URL | https://brandzy-owdhuw-preview.freebuff.site |
| Freebuff site ID | `c8d45489-0cd1-4d96-8382-1bd84f276bcf` |
| Platform | Freebuff Sites (Cloudflare Workers + static assets) |
| Production environment ID | `d8a4dc07-affc-43e6-a5da-63aacf0752d3` |
| Preview environment ID | `791c2587-1683-4696-b99c-a74a5aebc24e` |
| Production D1 binding `DB` | resource `96b2c6e1-002b-44b9-84d9-adef18867509` |
| Preview D1 binding `DB` | resource `cfed818c-4361-4208-98e9-85c87555f996` |
| Production published | `true` (`brandzy-production-publish-01`) |
| Latest production deploy | `brandzy-production-deploy-04`, operation `a073d7af-f494-4766-8f19-e5c8251b2151`, completed `2026-12-28T16:31:28.076Z` (`deployed_at` `2026-12-28T16:31:28.064Z`) |
| Latest preview deploy | `brandzy-preview-deploy-06`, operation `0d5f7a6b-13fd-42b0-836c-dab641f30368`, completed `2026-12-28T15:59:29.205Z` |

The deployed build is commit `2b5f1c6f70f6659373c63fc290021b5a7ef22f41` on `wix-headless` (five commits after the previous production commit `e5696a8`: `db3a0bc`, `5ab2e44`, `606eb86`, `be8dc23`, `2b5f1c6`). A local annotated rollback tag `production-checkpoint-2026-12-28` points at `e5696a8`; the prior production deployment was `brandzy-production-deploy-03` / `d5bbddf5-28b5-4e58-baea-6a4e022afa10` (published). No change was made to `main`, PR #1 was not merged, and the Wix site was not modified.

---

## 2. What runs in production

- **Worker adapter:** `editorial/worker/index.mjs`, bundled by `editorial/scripts/build-worker.mjs` to `editorial/worker-dist/worker.mjs` (esbuild, 27.0 kB).
- **Static app:** Vite production build in `editorial/dist/` served through the Worker's `env.ASSETS` binding.
- **Freebuff manifest:** `brandzy/deploy.json` (workspace-root relative path `brandzy/deploy.json`), entrypoint `worker.mjs`, `spa: false` so missing static assets return real 404s instead of HTML.
- **Routing:** Worker SPA fallback for extensionless app routes; direct routes and refresh return `index.html`; missing asset paths/extensions and unknown `/api/*` routes return real 404 responses.
- **Contact API:** `/api/health` and `/api/enquiry` run in the Worker. They use shared validation from `editorial/shared/lead-validation.mjs`, D1 `leads` and `rate_limits` tables (created lazily), duplicate protection and rate limiting.
- **Security headers:** CSP `frame-ancestors 'self' https://smartyadnan686.wixsite.com`, no `X-Frame-Options`, `X-Content-Type-Options: nosniff`, strict referrer policy, permissions policy, HSTS.
- **CSP note:** Freebuff Sites injects the Cloudflare Web Analytics beacon at its edge for browser requests. The CSP allows only the exact script host `https://static.cloudflareinsights.com` and report host `https://cloudflareinsights.com` in addition to `'self'`; all other third-party origins remain blocked.
- **Static delivery:** Cloudflare compression (Brotli observed), fingerprinted assets `public, max-age=31536000, immutable`, images/editorial art `max-age=86400`, HTML revalidated (`max-age=0, must-revalidate`), self-hosted Manrope WOFF2 with immutable caching.
- **No production secrets in frontend code or repository.** Only `.env.example` files are tracked.

The existing Node server (`editorial/server/index.mjs`) remains available for self-hosting but is not part of this Freebuff deployment.

---

## 3. Build and deploy commands

```bash
cd editorial
npm ci
VITE_SITE_URL="https://brandzy-owdhuw.freebuff.site" \
VITE_WIX_PARENT_ORIGINS="https://smartyadnan686.wixsite.com" \
npm run build:deploy
```

`build:deploy` runs `tsc --noEmit`, the Vite production build, and the Worker bundle. Deploy uses the Freebuff Sites tool with site ID `c8d45489-0cd1-4d96-8382-1bd84f276bcf`, environment `production` or `preview`, `manifestPath: "brandzy/deploy.json"`, and a unique `requestId`.

Production build output observed (2026-12-28, commit `2b5f1c6`):

- TypeScript check: passed (no errors).
- Vite build: passed; main JS `dist/assets/index-CUxa1rTQ.js` (509.14 kB, gzip 160.74 kB), CSS `dist/assets/index-28foUrQh.css` (190,281 bytes). Vite reported a non-blocking chunk-size warning for the main JS chunk (over 500 kB).
- Worker bundle: `worker-dist/worker.mjs` (101.1 kB / 103,536 bytes; bundled taxonomy data included).
- Secret scan: `node scripts/scan-secrets.mjs` passed.
- Bundle/live check: live JS and CSS bytes matched the local production build byte-for-byte on both preview and production; live HTML no longer references the old `index-DKzIEzfD.js` / `index-CPgtRmSQ.css` bundles (old asset path returns 404).

---

## 4. Production environment and integrations

Freebuff Sites inspect shows `variableQuota.used: 0`; no production environment variables or secrets are configured. The frontend needs no runtime secrets.

| Requirement | State | Action needed |
| --- | --- | --- |
| `VITE_SITE_URL` | Set at build time to `https://brandzy-owdhuw.freebuff.site` | Change and rebuild/redeploy if a custom domain is connected |
| `VITE_WIX_PARENT_ORIGINS` | Set at build time to `https://smartyadnan686.wixsite.com` | Add the custom Wix domain origin if Wix embeds on that host |
| D1 binding `DB` | Configured in preview and production | None |
| Brevo email delivery | **Not configured** (`/api/health` returns `{"ok":true,"service":"brandzy-contact","email":"not_configured"}`) | Set optional Worker secrets, then verify health and send a real test |
| Instagram | Verified `https://www.instagram.com/brandzy_marketingagency/` from the official Wix site; HTTP 200 | None |
| WhatsApp | `https://wa.me/919573749378`; HTTP 302 to the confirmed number | None |

Optional Brevo Worker secrets: `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, `BREVO_SENDER_NAME`. Keep values out of git and chat. With no Brevo secrets, enquiries are stored in D1 and the contact form clearly states that email delivery is not configured; it never claims an email was sent.

There is no leads admin UI. Leads are stored in the production D1 `leads` table. Two earlier QA leads from 24 December live form verification remain there, plus one new marked QA lead from the 2026-12-28 production verification (`Production Readiness Audit`, `production-readiness-audit-2026-12-28@example.com`); the duplicate resubmit was blocked and did not add another lead. No production data was removed.

---

## 5. Verification results

| Check | Result |
| --- | --- |
| `npm test` (Node unit/integration tests, 2026-12-28) | **18/18 passed** |
| Local browser suite (`node scripts/verify-ui.mjs`, 2026-12-28) | **130/130 passed** |
| Production build (`build:deploy`, 2026-12-28, commit `2b5f1c6`) | **Passed** |
| Preview live suite (2026-12-28, `brandzy-preview-deploy-06`) | **29/29 passed** |
| Live production browser suite against `https://brandzy-owdhuw.freebuff.site` (2026-12-28, commit `2b5f1c6`) | **29/29 passed** |
| Previous live production suite (2026-12-24, commit `e5696a8`) | 56/56 passed |
| Secret scan (`node scripts/scan-secrets.mjs`) | Passed — no committed key material matched |

The 2026-12-28 live suite (29 checks, passed on preview and production) covered:

- HTTP/availability: HTTPS 200 app shell; CSP exact Wix `frame-ancestors` and analytics hosts; no `X-Frame-Options`; HSTS/nosniff/referrer/permissions headers; Brotli compression; HTML revalidation and Cloudflare edge; fingerprinted JS/CSS immutable cache and MIME types; WebP artwork and official PNG logo caching; missing asset real 404; unknown API JSON 404; health `not_configured`; 400 invalid-enquiry validation and 415 non-JSON rejection; robots and sitemap on the production host.
- New-build identity: live HTML serves the new hashed JS/CSS bundles; live JS and CSS match the local production build byte-for-byte; HTTP redirects to HTTPS (301) and trailing-slash route redirects (308); old asset path returns 404.
- Direct routes: 9 primary routes, all 12 service URLs and all 162 individual type routes return HTTP 200 SPA shell.
- Responsive sweep: 11 routes (home, about, services, our-work, resources, article, contact, privacy, terms, SEO service, SEO audit type) at **390×844, 768×1024, 1024×768, 1440×900, 1920×1080** = 55 page loads; single H1, Manrope font, official masthead/footer logo, images, no horizontal overflow, no hidden reveals, no console/page/same-origin request errors; Privacy and Terms `noindex` verified at all widths.
- Service hierarchy: all 12 service pages at 1440 and 390 show all 40 categories expanded with 162 types and 324 offering names, descriptions visible, offering tags, source labels, routes and summary; counts per service 01:19, 02:35, 03:15, 04:10, 05:9, 06:21, 07:9, 08:6, 09:8, 10:8, 11:15, 12:7.
- Type pages: all 162 type routes loaded in the browser with correct H1, offerings count, source label, enquiry form pre-selection and no overflow.
- Interactions: hover/focus/pressed states on nav, CTA, index row, service cards, category header, type entry, offering detail toggle, type page link and journal card; mega-menu lists all 12 services and Analytics 35 types; mobile drawer lists 12 services, expands Analytics types, closes and fits at 390.
- Contact: confirmed email, phone, WhatsApp and Instagram links in footer, closing feature, Contact page and mobile drawer; WhatsApp (302) and Instagram (200) destinations checked externally.
- Contact form on production: live disclosure says email is not configured and offers direct links; empty submit shows client validation with zero API calls; one marked QA lead stored; duplicate resubmit shows already-received and makes no extra lead; WhatsApp/email disclosure remains on success.
- Privacy and Terms: draft `noindex` pages confirmed in the browser and not presented as legally reviewed.

The previous 56-check live suite (2026-12-24, commit `e5696a8`) covered:

- HTTP/availability: HTTPS 200 app shell; CSP exact Wix `frame-ancestors`; no `X-Frame-Options`; HSTS/nosniff; Brotli compression; HTML revalidation; Cloudflare edge; fingerprinted JS immutable cache and JavaScript MIME; image MIME/cache; WOFF2 MIME/cache; missing asset 404; API JSON 404; health `not_configured`; robots and sitemap on the production host.
- Direct routes: all 12 routes and all 12 service URLs return HTTP 200 HTML.
- Responsive sweep: all 12 routes at **390×844, 768×1024, 1024×768, 1440×900, 1920×1080** with correct single H1, self-hosted font, images, official logos, canonical host, no horizontal overflow, no hidden reveals, and no console/network errors.
- Services: homepage index, services overview, mega-menu (01–12) and footer links match the canonical order; a mega-menu link navigates correctly; all 12 service pages render directly with name, number, status, canonical and assets; refresh keeps dynamic service and journal article URLs.
- Contact: exact email `brandzy26@gmail.com`, phone `+91 9573749378`/`tel:+919573749378`, WhatsApp `https://wa.me/919573749378`, verified Instagram profile in footer, Contact page, The Next Edition and mobile drawer; four-column desktop footer on one row; readable 2×2 mobile grid.
- Contact form on production: live disclosure says email is not configured and offers direct links; empty submit shows client validation with zero API calls; valid submit returns success and keeps the disclosure; duplicate submit returns already-received. WhatsApp and Instagram destinations were checked externally (302 and 200).
- Navigation/motion: desktop Contact and Let's Talk CTA, mobile menu button/drawer, focus and scroll lock, Esc close, drawer navigation and CTA; page transition/ambient glow/contour draw active; closing reveal reaches opacity 1.
- Wix-origin iframe harness (route-intercepted harness at the exact `https://smartyadnan686.wixsite.com` origin pointing an iframe at the production URL; Wix site not modified): app loads inside the frame under CSP; height messages arrive at the exact Wix origin and are clamped; iframe height equals content at 1440 and after a 390px resize (no nested scrollbar); in-frame navigation works without moving the parent URL and height updates; direct `/contact` works inside the frame; no console or network errors.

Real external availability check: direct HTTPS requests to the public URL resolved and returned HTTP 200 through Cloudflare with valid TLS, without any local proxy or localhost dependency.

---

## 6. Wix embedding readiness

- Target host: `https://smartyadnan686.wixsite.com/brandzy`.
- `Content-Security-Policy` includes `frame-ancestors 'self' https://smartyadnan686.wixsite.com`.
- No `X-Frame-Options` header is sent.
- The app sends `{ type: "brandzy:embed:height", version: 1, height: <clamped 320–20000> }` only to the exact allowlisted parent origin. It has no outbound external runtime dependency on Wix APIs and trusts no inbound messages.
- The production URL was tested inside an iframe on the exact Wix origin using a local route-intercepted harness. This verifies headers, frame loading, messaging, resizing and in-frame routing at the protocol level.
- **The live Wix editor was not modified and no live Wix page embedding was performed.** The Wix integration/publish step must be handled separately with approval. The embed instructions remain in `editorial/README.md` §5.

---

## 7. Custom domain status and steps

No custom domain is configured. The current public URL is the Freebuff subdomain `https://brandzy-owdhuw.freebuff.site`. The available Freebuff Sites tool has no custom-domain action, so no domain or DNS was purchased, changed or connected.

Steps when a Brandzy domain is approved:

1. Choose the canonical domain (for example `www` or apex) and confirm who controls its DNS.
2. Add the custom domain in the Freebuff Sites account/dashboard for site `c8d45489-0cd1-4d96-8382-1bd84f276bcf`, and read the exact DNS record type, host and target that Freebuff provides. Do not guess the target.
3. Create only the DNS record(s) Freebuff specifies; wait for domain verification and the platform TLS certificate.
4. Rebuild and redeploy with `VITE_SITE_URL` set to the new HTTPS origin and, if Wix embeds from the custom domain, add that exact origin to `VITE_WIX_PARENT_ORIGINS` and the Worker CSP `frame-ancestors`.
5. Update `robots.txt`, `sitemap.xml` and canonical/OG URLs via the rebuild; recheck redirects, HTTPS, CSP, missing-asset 404s and the live browser suite.
6. Update the Wix embed URL only after explicit Wix approval.

---

## 8. Known limitations and approval actions

Known limitations:

- Brevo is not configured; live email delivery is unverified. The contact form stores leads in D1 and discloses this.
- The live Wix editor embed is not tested; only the exact-origin production harness and headers were verified.
- No custom domain or DNS changes.
- Privacy and Terms remain draft `noindex` pages needing legal review.
- Three known QA leads remain in production D1 (two from 24 December, one marked lead from 28 December); there is no admin UI.
- Our Work remains an honest empty state; editorial images are original generated art.
- Freebuff Sites quota is active; usage is low at deployment time.

Actions requiring owner approval:

- Add Brevo credentials and approve a real email delivery test.
- Embed the production URL in the official Wix site (and publish it) — not done in this task.
- Connect a custom domain and change DNS records — not done in this task.
- Decide whether to delete the three known QA leads from production D1.
- Complete legal review of Privacy and Terms before launch.
