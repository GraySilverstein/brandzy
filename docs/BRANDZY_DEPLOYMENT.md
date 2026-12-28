# Brandzy Production Deployment — Freebuff Sites

**Date:** 2026-12-24 (deployment record); updated 2026-12-28  
**Branch:** `wix-headless`  
**Previous checkpoint:** `a62ecd8` (the deployment changes are committed after this checkpoint)  
**Status:** Live and published on Freebuff Sites at commit `e5696a8`

> **Not yet deployed (2026-12-28):** the `wix-headless` working tree now contains the exhaustive service taxonomy (162 types), typography and brand colour pass, plus the interaction and typography polish. It passed local checks (`npm test` 18/18, `node scripts/verify-ui.mjs` 130/130, clean build) but **production was not redeployed** and still runs `e5696a8`. No deployment tool was available in that session. See [`BRANDZY_REFERENCE_EXTRACTION_AUDIT.md`](BRANDZY_REFERENCE_EXTRACTION_AUDIT.md), [`BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md`](BRANDZY_VISUAL_TYPOGRAPHY_OVERHAUL.md), [`BRANDZY_SERVICE_HIERARCHY_DISPLAY.md`](BRANDZY_SERVICE_HIERARCHY_DISPLAY.md), [`BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md`](BRANDZY_INTERACTION_TYPOGRAPHY_POLISH.md) and [`BRANDZY_TAXONOMY_UPGRADE_REPORT.md`](BRANDZY_TAXONOMY_UPGRADE_REPORT.md). When approved, deploy with the same `build:deploy` command and production variables below, then re-run the live suite.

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
| Latest production deploy | `brandzy-production-deploy-03`, completed `2026-12-24T16:32:11.236Z` |
| Latest preview deploy | `brandzy-preview-deploy-05`, completed `2026-12-24T16:32:02.742Z` |

The deployed build is the `wix-headless` working tree based on `a62ecd8`; the exact deployed source commit is the commit that contains this document (see `git log -1 --oneline wix-headless`). No change was made to `main`, PR #1 was not merged, and the Wix site was not modified.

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

Production build output observed:

- TypeScript check: passed (no errors).
- Vite build: passed; main JS `dist/assets/index-DKzIEzfD.js` (441.28 kB, gzip 140.09 kB), CSS `dist/assets/index-CPgtRmSQ.css`, main entry chunk loaded; form chunk `dist/assets/EnquiryForm-CMTBpqgR.js`.
- Worker bundle: `worker-dist/worker.mjs` (27.0 kB).
- Bundle scan: verified Instagram URL and production/Wix origins are present; the only localhost/127.0.0.1 strings are inside the framework's embed-origin helper (declines messaging on HTTP localhost), not a dependency on localhost.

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

There is no leads admin UI. Leads are stored in the production D1 `leads` table. Two QA leads from live form verification remain there (name `Production Verification`, `.example` email addresses); one duplicate attempt correctly did not create another lead.

---

## 5. Verification results

| Check | Result |
| --- | --- |
| `npm test` (Node unit/integration tests, 2026-12-24) | **13/13 passed** (18/18 after the 2026-12-28 taxonomy pass, re-audit and visual/typography overhaul) |
| Production build (`build:deploy`) | **Passed** |
| Live production browser suite against `https://brandzy-owdhuw.freebuff.site` | **56/56 passed** |
| Prior local browser suite (before deployment changes, commit `a62ecd8`) | 99/99 passed |
| Secret scan | See `editorial/scripts/scan-secrets.mjs` run before commit |

The 56-check live suite covered:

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
- Two QA leads remain in production D1; there is no admin UI.
- Our Work remains an honest empty state; editorial images are original generated art.
- Freebuff Sites quota is active; usage is low at deployment time.

Actions requiring owner approval:

- Add Brevo credentials and approve a real email delivery test.
- Embed the production URL in the official Wix site (and publish it) — not done in this task.
- Connect a custom domain and change DNS records — not done in this task.
- Decide whether to delete the two QA leads from production D1.
- Complete legal review of Privacy and Terms before launch.
