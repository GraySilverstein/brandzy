# Brandzy Editorial App — Status and Verification

**Date:** 2026-12-24
**Location:** `editorial/` (React + Vite + TypeScript)
**Companion guide:** [`editorial/README.md`](../editorial/README.md)

---

## 1. Outcome

The Brandzy editorial magazine identity is implemented as a portable React + Vite + TypeScript application, separate from the legacy Vite/Astro/Headless work and the separate Talos site. It can run standalone and is prepared for embedding in a Wix host through HTTPS.

Implemented surface:

- Magazine masthead, issue label `Issue 01 / 2026 / The Building Brands Issue`.
- Cover-story hero, Editor's Note, The Index, Behind the Work, Featured Stories, The Journal.
- Blue closing contact feature using `#015DF2` (the blue sampled from the supplied Brandzy logo; controlled by `--blue` in `src/styles/tokens.css`).
- Magazine-style footer.
- Editorial service catalogue plus all 12 service detail pages with statuses preserved.
- About, Our Work honest empty state, Resources/The Journal with 3 original guides and article pages, Contact, draft Privacy/Terms, 404.
- Manrope typography, self-hosted. Approved four-colour palette retained; blue is limited to the closing contact feature and its action.
- Contact form with shared client/server validation, honeypot, timing bot check, 15-minute duplicate protection, per-email rate limit, JSON lead storage and optional Brevo email.

Key files:

- App: `editorial/src/`
- Content: `editorial/src/content/site.json`, `services.json`, `resources.json`
- Shared validation: `editorial/shared/lead-validation.mjs`
- Contact API/server: `editorial/server/contact-service.mjs`, `editorial/server/index.mjs`
- Deployment headers: `editorial/public/_headers`, `_redirects`
- Iframe height messaging: `editorial/src/lib/embed.ts`
- Verification script: `editorial/scripts/verify-ui.mjs`

---

## 2. Checks actually run

| Check | Result |
| --- | --- |
| `npm run build` (`tsc --noEmit` + Vite production build) | Passed |
| `npm test` (8 Node tests: validation, duplicate, concurrency, rate limit, Brevo configured/failure, config) | 8/8 passed |
| `node scripts/verify-ui.mjs` (Edge via `playwright-core`) | 63/63 passed |
| Visual inspection of screenshots at 390, 768, 1024, 1440, 1920 widths | Completed for key pages/sections |
| `node scripts/scan-secrets.mjs` (from repo root) | Passed — no committed key material matched |

Browser verification covered all 12 routes at 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080: heading structure, no horizontal overflow, Manrope font loaded, images loaded, no hidden reveal content, no console/page/network errors. It also covered skip link, desktop services dropdown keyboard behaviour, mobile drawer focus/scroll/lock, direct route load and refresh, service filters (12 total / 5 Available / 2 Ready · Key Pending / 5 Planned), contact validation/storage/duplicate handling, server headers and API validation, and a local cross-origin iframe harness.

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

- **Not tested inside an actual Wix site.** The connected Wix app exposes account-level tools only; it has no page/editor, CMS-write, Velo or publish tools, and no native Brandzy Wix site exists. The only Brandzy site `ac972c51-9426-4c61-a052-840eade9a4f9` is Wix-managed Headless and cannot be converted in place. The local harness is evidence of iframe behaviour, not proof of Wix compatibility. **Do not claim Wix compatibility until the live embedded page is tested.**
- **Not deployed.** No hosting credentials or target host were provided; there is no public HTTPS URL yet.
- **Brevo is not configured.** Leads are stored on disk and email status is recorded as `skipped_not_configured`. Live Brevo delivery was not tested; mock-transport tests pass.
- **Legal pages are drafts.** Privacy and Terms are marked `noindex` and need owner/legal review, entity details and governing law before publication.
- **No real portfolio or testimonials.** Our Work remains an honest empty state. Do not seed invented clients, results or statistics.
- **JSON lead store is single-instance.** Use a persistent volume and one server instance, or replace the store with a database before horizontal scaling.

---

## 4. Minimum manual actions to finish deployment and Wix testing

1. **Deploy to HTTPS.** Use the Node server (includes `/api/enquiry`) behind TLS, or a static host plus separate contact API. Set `VITE_SITE_URL` at build time, a persistent `LEAD_STORE_PATH`, and optional `BREVO_*` secrets. Full commands are in `editorial/README.md` §4.
2. **Set exact origins.** Build with `VITE_WIX_PARENT_ORIGINS` set to the exact Wix site origin (e.g. `https://your-site.wixsite.com` or the connected custom domain). Set server `FRAME_ANCESTORS` to the same origin and keep `X-Frame-Options` absent.
3. **Add the Wix embed.** In the intended Wix Harmony site, add an Embed a Site / HTML iframe pointing to the HTTPS app URL. Apply the height-message listener from `editorial/README.md` §5 if the host supports it; if Harmony cannot auto-resize, verify the available auto-height option or report the limitation.
4. **Test live on Wix.** Check 390, 768, 1024, 1440 and 1920 widths, navigation, refresh, fonts/images, no nested scrollbar, contact submission, blue closing feature, console and network. Do not publish or claim compatibility before this passes.
5. **Record the published URL and results** in the release report, then commit.

No change was made to `main`, PR #1 was not merged, and the separate Talos site was not touched.
