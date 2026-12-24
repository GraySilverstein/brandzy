# Brandzy — Native Wix Build Kit

**Current status: prepared, not deployed.** The Wix app is connected to the account, but it exposes no page, CMS-write, Velo or publish tools, site-scoped calls fail without a site context, and no native Wix site exists for Brandzy. The existing `ac972c51-9426-4c61-a052-840eade9a4f9` site is Wix-managed **Headless** (Astro) and cannot be converted in place into a Wix Editor/Studio site. See `../docs/BRANDZY_RELEASE_REPORT.md` §12 for the verified evidence.

This folder contains everything needed to build and publish the native Wix site once the owner provides a native Wix Studio/Editor site (or access to create one):

| Path | Purpose |
| --- | --- |
| `content/site.json` | Brand metadata, navigation, homepage, About, Services index, Our Work, Resources, Contact and legal draft copy |
| `content/services.json` | All 12 services with honest availability, full detail sections and SEO fields |
| `content/resources.json` | 3 original studio guides |
| `cms/collections.md` | CMS collection IDs, fields, permissions and dynamic page notes |
| `cms/services.csv`, `cms/resources.csv` | Import files for Wix CMS (generate with `python scripts/export-csv.py`) |
| `design-tokens.css` | Token reference for Wix theme settings |
| `velo/backend/lead-validation.js` | Pure validation/normalisation helpers (Node-tested) |
| `velo/backend/leads.web.js` | Enquiry web method: validation, dedupe, rate limit, CMS, optional Brevo |
| `velo/backend/maintenance.js` + `jobs.config` | Hourly cleanup of expired rate-limit rows |
| `velo/page/contact-page.js` | Contact page code (element IDs listed at the top) |
| `velo/page/service-detail-page.js` | Service dynamic page code |
| `tests/` | Node tests for validation and content integrity |

Brand assets are in `../brand-assets/` (logo variants, icons, QA sheets, `scripts/prepare_brand_assets.py`).

---

## Build steps

### 0. Choose the right Wix site

- Create or use a **native Wix Studio or Wix Editor** site owned by Brandzy (not the existing Headless site and not any unrelated Wix site).
- Do not modify any unrelated Wix site (including the separate site ID `7a09bc27-1cdd-466a-9023-85fdce243d3c`).
- Keep the existing Headless site running until the native site is approved. Do not delete repositories, databases or deployed resources as part of this kit.

### 1. Brand theme in Wix

Use `docs/BRANDZY_DESIGN_SYSTEM.md` and `design-tokens.css`:

- Colours: Dark Void `#0C0C0C`, Dark Maroon `#390007`, Maui Mist `#F0F4F5`, Shining Knight `#9BA0AB`.
- Fonts: **Cormorant Garamond** for headings, **Manrope** for body and UI.
- Set page background Dark Void, section backgrounds alternating Maui Mist / Dark Void, with one Dark Maroon feature band.
- Set primary button Dark Maroon with Maui Mist text; hover `#4B181F`.

### 2. Upload logo and icons to Wix Media Manager / site settings

From `../brand-assets/`:

- Header: `logo/brandzy-logo-header.png` (900 × 230 RGBA) → place top-left at 150–180px wide desktop, 128–150px mobile.
- Hero: header lockup 150–200px wide (or symbol 56–72px).
- Footer: `logo/brandzy-logo-footer.png` (1200 × 431 RGBA) at 200–240px wide on Dark Void.
- Favicons / app icons: `icons/favicon.ico`, `favicon-32x-32.png`, `favicon-16x-16.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `site.webmanifest`.
- Never recolour, stretch or redraw the logo. The gradient stays inside the logo only.

### 3. Pages and URLs

Create these pages in Wix and use the copy in `content/`:

| Page | URL | Notes |
| --- | --- | --- |
| Home | `/` | Hero, brand intro, services overview, Why Brandzy (maroon band), Our Work (honest empty state), Process, Contact, Footer |
| About | `/about` | Studio introduction, who we serve, how we work, principles |
| Services | `/services` | Catalogue with status legend; featured + compact listings |
| Service detail (dynamic) | `/services/{slug}` | Dynamic page bound to `Services` CMS; 12 URLs |
| Our Work | `/our-work` | Honest empty state; CMS ready for verified projects |
| Resources | `/resources` | Guide index from `Resources` CMS |
| Resource detail (dynamic) | `/resources/{slug}` | Optional dynamic page for guides |
| Contact | `/contact` | Enquiry form + what happens next |
| Privacy Policy | `/privacy-policy` | **Draft legal copy — owner/legal review required before publishing** |
| Terms of Service | `/terms-of-service` | **Draft legal copy — owner/legal review required before publishing** |
| Booking (optional) | `/book-a-consultation` | Requires Wix Bookings setup; not configured |

Navigation: Home · About · Services (dropdown of 12 services, grouped) · Our Work · Resources · Contact + **Let's Talk** CTA → `/contact`. Footer: full logo, studio links, service links, contact/legal links, copyright.

### 4. Create CMS collections and import content

Follow `cms/collections.md` exactly (collection IDs, field keys, permissions). Then:

1. Run `python scripts/export-csv.py` to regenerate `cms/services.csv` and `cms/resources.csv` from the JSON.
2. Import `cms/services.csv` into `Services` and `cms/resources.csv` into `Resources` in Wix CMS.
3. Apply bullet/number formatting to Rich Text fields if needed.
4. Create dynamic page `/services/{slug}` bound to `Services`; bind all detail fields; show status label text.
5. Do not seed `PortfolioProjects` or `Testimonials` with fictional entries.

### 5. Add Velo code

In the Wix editor's code panel (or Wix IDE, `src/` structure):

- Add `backend/lead-validation.js`, `backend/leads.web.js`, `backend/maintenance.js`, `backend/jobs.config`.
- Attach `page/contact-page.js` to Contact.
- Attach `page/service-detail-page.js` to the service dynamic page.
- Create the page elements with the exact IDs listed at the top of each page file (inputs, checkbox, hidden honeypot `#hpField`, submit button `#submitButton`, status text `#formStatus`, dataset `#servicesDataset`).
- Make `#hpField` visually hidden with `tabindex="-1"` and `autocomplete="off"`.
- Do not use the Wix Forms app for these two forms unless you replace the page code; the kit expects individual Velo inputs.

### 6. Configure secrets and email

In Wix Secrets Manager add (only when available):

- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_INTERNAL_EMAIL`, `BREVO_SENDER_NAME`.

Without them the lead still saves and email status is recorded as `skipped_not_configured`. Do not enable a Wix Automation that also sends an acknowledgement, or the visitor gets two emails. Test the full workflow and record results; untested means not working.

### 7. Configure optional booking and analytics

- **Wix Bookings:** follow `docs/BRANDZY_AUTOMATION_ARCHITECTURE.md` §4 (service, availability, time zone display, cancel/reschedule policies, notifications, double-booking checks).
- **Wix Analytics:** free and built in once published.
- **GA4 / Search Console:** require a Wix Premium plan and a connected domain; connect in Marketing Integrations / SEO checklist. See `docs/BRANDZY_ANALYTICS_ARCHITECTURE.md`.

### 8. SEO and metadata

- Use the `seoTitle` / `seoDescription` fields for service pages and the `seo` objects in `site.json` for other pages.
- Set canonical URLs, Open Graph title/description/image, and favicon in Wix SEO settings.
- Add a sitemap (Wix generates it) and check that legal pages are only published after approval.

### 9. Test before publishing

- Desktop and mobile at 1920×1080, 1440×900, 1024×768, 390×844 and 375×812.
- Keyboard navigation, focus rings, mobile drawer, dropdown, skip link.
- Contrast against the table in the design system.
- Enquiry: valid submit, invalid fields, duplicate within 15 minutes, rate limit, Brevo status, status in CMS.
- Every service URL, planned-service labels, empty states, footer links.
- No horizontal overflow; no wording from the previous product direction; no invented testimonials, clients or statistics.

### 10. Publish and record

Publish in Wix, verify the live domain over HTTPS, run the smoke tests above on the published site, and update `docs/BRANDZY_RELEASE_REPORT.md` with actual results. Only after the native site is live and approved should the old Headless/Astro implementation and legacy Vite app be retired.
