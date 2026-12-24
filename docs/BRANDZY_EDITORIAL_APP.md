# Brandzy Editorial App — Status and Verification

**Date:** 2026-12-24
**Location:** `editorial/` (React + Vite + TypeScript)
**Companion guides:** [`editorial/README.md`](../editorial/README.md) · [`BRANDZY_CONTACT_AUDIT.md`](BRANDZY_CONTACT_AUDIT.md) (official contact details, link tests and location audit) · [`BRANDZY_DESIGN_AUDIT.md`](BRANDZY_DESIGN_AUDIT.md) (screenshots, palette, logo and responsive audit) · [`BRANDZY_MOTION_AUDIT.md`](BRANDZY_MOTION_AUDIT.md) (motion, glow, reduced-motion audit and before/after recordings)

---

## 1. Outcome

The Brandzy editorial magazine identity is implemented as a portable React + Vite + TypeScript application, separate from the legacy Vite/Astro/Headless work and the separate Talos site. It can run standalone and is prepared for embedding in a Wix host through HTTPS.

Implemented surface:

- Magazine masthead, issue label `Issue 01 / 2026 / The Building Brands Issue`.
- Cover-story hero, Editor's Note, The Index, Behind the Work, Featured Stories, The Journal.
- The Next Edition: blue closing contact feature using approved `#0062F5` with `#F5F5F5` text, white CTA, contour lines and the four contact columns.
- The Colophon: magazine-style footer with official logo, edition meta, link columns, the four-column contact band **INQUIRIES / CONNECT / STUDIO / REACH OUT** and the studio enquiry route.
- Central contact configuration (`editorial/shared/contact-config.mjs`): single source for `brandzy26@gmail.com`, `+91 9573749378`, WhatsApp `https://wa.me/919573749378`, Instagram and the four footer columns. Used by footer, Contact page, The Next Edition, mobile drawer and enquiry form disclosure via `ContactGrid.tsx`.
- Editorial service catalogue plus all 12 service detail pages with statuses preserved; each detail page has an accent-matched service file image.
- Canonical service registry (`editorial/shared/service-registry.mjs`) drives service order, IDs, numbers, names, routes, availability labels, summaries and accents. The mega-menu columns (01–06 and 07–12), homepage index, services overview, footer links, mobile drawer, related services, sitemap order, form options and server validation all consume the same registry. Existing service URLs are unchanged.
- About, Our Work honest empty state (typographic empty archive plate, no invented case studies), Resources/The Journal with 3 original guides and article pages, Contact, draft Privacy/Terms, 404.
- Official Brandzy logo PNG used unchanged in masthead and colophon on `#050505` with `mix-blend-mode: lighten`; original 1552×1013 asset.
- Approved 14-colour palette centralised in `src/styles/tokens.css`; blue dominant, cyan secondary, other brand colours reserved for service accents, status and editorial artwork.
- Manrope only, self-hosted. Seven original editorial still-life images in `public/editorial/`; no text, logos, people or client work.
- Motion and atmosphere enhancement pass: Framer Motion page transitions, one-shot IntersectionObserver editorial reveals and staggered groups, CSS blue/cyan ambient glow, desktop-only pointer light, refined hover/focus states, contour-line draws and full reduced-motion handling. No new dependency; no redesign.
- Contact form with shared client/server validation, honeypot, timing bot check, 15-minute duplicate protection, per-email rate limit, JSON lead storage and optional Brevo email.

Key files:

- App: `editorial/src/`
- Content: `editorial/src/content/site.json`, `services.json` (long-form copy keyed by stable service ID), `resources.json`
- Canonical service registry: `editorial/shared/service-registry.mjs` + `service-registry.d.mts`
- Central contact config: `editorial/shared/contact-config.mjs` + `contact-config.d.mts`
- Shared contact grid: `editorial/src/components/ContactGrid.tsx`
- Shared validation: `editorial/shared/lead-validation.mjs` (re-exports service slugs and names from the registry)
- Contact API/server: `editorial/server/contact-service.mjs`, `editorial/server/index.mjs`
- Deployment headers: `editorial/public/_headers`, `_redirects`
- Iframe height messaging: `editorial/src/lib/embed.ts`
- Editorial art and contours: `editorial/src/components/EditorialArt.tsx`, `ContourLines.tsx`
- Motion primitives: `editorial/src/components/Reveal.tsx`, `RevealGroup.tsx`, `editorial/src/lib/reveal.ts`, `editorial/src/lib/pointerGlow.ts`
- Verification script: `editorial/scripts/verify-ui.mjs` (99 checks)
- Contact audit: `docs/BRANDZY_CONTACT_AUDIT.md`
- Design audit: `docs/BRANDZY_DESIGN_AUDIT.md` + screenshots in `docs/audit/`
- Motion audit: `docs/BRANDZY_MOTION_AUDIT.md` + before/after media in `docs/audit/motion/`

---

## 2. Checks actually run

| Check | Result |
| --- | --- |
| `npm run build` (`tsc --noEmit` + Vite production build) | Passed |
| `npm test` (13 Node tests: validation, duplicate, concurrency, rate limit, Brevo configured/failure, config, canonical service order/routes/IDs, central contact config, conflicting-contact scan) | 13/13 passed |
| `node scripts/verify-ui.mjs` (Edge via `playwright-core`) | 99/99 passed |
| Visual inspection of screenshots at 390, 768, 1024, 1440, 1920 widths | Completed for key pages/sections |
| `node scripts/scan-secrets.mjs` (from repo root) | Passed — no committed key material matched |

Browser verification covered all 12 routes at 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080: heading structure, no horizontal overflow, Manrope font loaded, images loaded, official masthead/footer logo, no hidden reveal content, no console/page/network errors. It also covered the approved-palette-only CSS scan, 14 matching design tokens, closing feature colour, internal links/hash targets, skip link, desktop services dropdown keyboard behaviour, mobile drawer focus/scroll/lock, direct route load and refresh, service filters (12 total / 5 Available / 2 Ready · Key Pending / 5 Planned), contact validation/storage/duplicate handling, server headers and API validation, and a local cross-origin iframe harness.

Motion checks (14 checks added in the motion pass; total then 80/80) cover page transition and ambient blue/cyan glow, contour draws, desktop pointer glow, button hover/focus glow, index hover accent/arrow/status, feature hover zoom/frame glow/link visibility, routing/history across page transitions, normal-motion overflow at all five widths, reduced-motion state and navigation, console errors, touch pointer behaviour and tap navigation. All 66 original checks still pass.

Service-order checks (9 new browser checks added in the service-order pass) cover the canonical registry order (01–12), unique IDs/numbers/routes, exact names and availability labels, all 12 service URLs direct, all 12 mega-menu links, two balanced menu columns with identical typography/spacing/dividers/status conventions, homepage index, services overview, footer links, mobile drawer order and mega-menu/overview parity. Three Node tests cover the registry sequence, metadata and route mapping plus one-to-one detail records. Before/after motion media remains in `docs/audit/motion/` with details in [`BRANDZY_MOTION_AUDIT.md`](BRANDZY_MOTION_AUDIT.md).

Contact-integration checks (10 new browser checks; total 99/99) cover exact four-column links in the footer, Contact page, The Next Edition and mobile drawer; four-column footer alignment; desktop Contact navigation and Let's Talk CTA; mobile Let's Talk CTA; email-delivery disclosure in the form and success state; and no claim that an email was sent. Two new Node tests cover the central contact config and scan editorial source for conflicting contact values. WhatsApp and Instagram HTTP destinations were checked with `curl`; full audit in [`BRANDZY_CONTACT_AUDIT.md`](BRANDZY_CONTACT_AUDIT.md).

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
- **Brevo is not configured.** Leads are stored on disk and email status is recorded as `skipped_not_configured`. Live Brevo delivery was not tested; mock-transport tests pass. The enquiry form and success state disclose that email delivery is not configured and never claim an email was sent.
- **Instagram profile URL is not present.** The repository contains only the legacy generic `https://instagram.com` destination. The `CONNECT` column preserves it and opens Instagram's home page, not a verified Brandzy profile. No handle was invented; supply the confirmed profile URL and update `editorial/shared/contact-config.mjs`.
- **Mail and phone handoff.** Automated checks verify the exact `mailto:brandzy26@gmail.com` and `tel:+919573749378` links and schemes, but headless Edge cannot open a local mail client or place a call. WhatsApp redirected correctly to `api.whatsapp.com/send` with the confirmed number; Instagram redirected to `https://www.instagram.com/`.
- **Legal pages are drafts.** Privacy and Terms are marked `noindex` and need owner/legal review, entity details and governing law before publication.
- **No real portfolio or testimonials.** Our Work remains an honest empty state. Featured Stories are explicitly labelled service features. Do not seed invented clients, results or statistics.
- **Editorial imagery.** The seven still-life images are original generated art for this issue, not client or studio photography; replace files in `public/editorial/` if approved photography is supplied. Existing favicons/PWA icons remain; they are not the masthead logo.
- **Supplied WebP URL.** It resolves to a 1366×720 Wix page screenshot, not a logo; the supplied PNG is the official asset in use.
- **JSON lead store is single-instance.** Use a persistent volume and one server instance, or replace the store with a database before horizontal scaling.

---

## 4. Minimum manual actions to finish deployment and Wix testing

1. **Deploy to HTTPS.** Use the Node server (includes `/api/enquiry`) behind TLS, or a static host plus separate contact API. Set `VITE_SITE_URL` at build time, a persistent `LEAD_STORE_PATH`, and optional `BREVO_*` secrets. Full commands are in `editorial/README.md` §4.
2. **Set exact origins.** Build with `VITE_WIX_PARENT_ORIGINS` set to the exact Wix site origin (e.g. `https://your-site.wixsite.com` or the connected custom domain). Set server `FRAME_ANCESTORS` to the same origin and keep `X-Frame-Options` absent.
3. **Add the Wix embed.** In the intended Wix Harmony site, add an Embed a Site / HTML iframe pointing to the HTTPS app URL. Apply the height-message listener from `editorial/README.md` §5 if the host supports it; if Harmony cannot auto-resize, verify the available auto-height option or report the limitation.
4. **Test live on Wix.** Check 390, 768, 1024, 1440 and 1920 widths, navigation, refresh, fonts/images, no nested scrollbar, contact submission, blue closing feature, console and network. Do not publish or claim compatibility before this passes.
5. **Record the published URL and results** in the release report, then commit.

No change was made to `main`, PR #1 was not merged, and the separate Talos site was not touched.
