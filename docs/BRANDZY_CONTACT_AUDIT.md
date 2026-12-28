# Brandzy Contact Integration Audit

**Date:** 2026-12-24
**Scope:** Editorial magazine app in `editorial/` (React + Vite + TypeScript)
**Companion guides:** [`editorial/README.md`](../editorial/README.md) · [`BRANDZY_EDITORIAL_APP.md`](BRANDZY_EDITORIAL_APP.md)

---

## 1. Official details and central configuration

All published contact details come from one file:

`editorial/shared/contact-config.mjs`

| Detail | Display value | Link destination | Notes |
| --- | --- | --- | --- |
| Email | `brandzy26@gmail.com` | `mailto:brandzy26@gmail.com` | Exact confirmed address. |
| Phone | `+91 9573749378` | `tel:+919573749378` | Same number as WhatsApp. |
| WhatsApp | `WhatsApp` | `https://wa.me/919573749378` | Opens in a new tab with `rel="noopener noreferrer"`. |
| Instagram | `Instagram` | `https://www.instagram.com/brandzy_marketingagency/` | Verified from the official Brandzy Wix site. See §4. |

The config also fixes the required order of the four footer columns:

1. **INQUIRIES** → `brandzy26@gmail.com`
2. **CONNECT** → `Instagram`
3. **STUDIO** → `WhatsApp`
4. **REACH OUT** → `+91 9573749378`

`ContactGrid.tsx` renders these columns. Footer, Contact page, The Next Edition and the mobile drawer all import the same config, so the values cannot drift between components.

---

## 2. Where each detail appears

| Surface | Component / file | Email | Phone | WhatsApp | Instagram |
| --- | --- | --- | --- | --- | --- |
| Website footer | `editorial/src/components/Footer.tsx` + `ContactGrid.tsx` | INQUIRIES column | REACH OUT column | STUDIO column | CONNECT column |
| Contact page | `editorial/src/pages/ContactPage.tsx` + `ContactGrid.tsx` | Direct lines band | Direct lines band | Direct lines band | Direct lines band |
| Homepage The Next Edition | `editorial/src/components/ClosingFeature.tsx` + `ContactGrid.tsx` | Closing feature contact band | Closing feature contact band | Closing feature contact band | Closing feature contact band |
| Mobile navigation drawer | `editorial/src/components/Masthead.tsx` + `ContactGrid.tsx` | Contact block in drawer | Contact block in drawer | Contact block in drawer | Contact block in drawer |
| Enquiry form | `editorial/src/components/EnquiryForm.tsx` | Delivery notice + success state | Not repeated in form (phone stays in the four contact surfaces) | Delivery notice + success state | Not repeated in form |
| Footer correspondence meta | `editorial/src/components/Footer.tsx` | Links to `/contact` (no duplicate address) | — | — | — |

The footer keeps its existing magazine layout and brand/navigation columns. The new four-column contact band sits between the Colophon statement and the brand/navigation block. Desktop uses four columns with vertical dividers; tablet uses 2×2; mobile stacks to one column. The mobile drawer uses a compact 2×2 grid.

---

## 3. Link verification

### Automated browser checks (`editorial/scripts/verify-ui.mjs`)

Each contact surface is inspected in Microsoft Edge through `playwright-core`. For every one of the four columns, the check compares the rendered heading, label, `href`, `target` and `rel` with the central config:

- Footer: exact four columns, and all four column tops align on one row at desktop width.
- Contact page: exact four direct-contact links.
- Homepage The Next Edition: exact four contact links.
- Mobile drawer at 390×844: exact four contact links, plus the mobile **Let's Talk** CTA opens `/contact`.
- Desktop **Contact** navigation link opens `/contact`.
- Desktop **Let's Talk** CTA opens `/contact`.

### Destination checks

| Link | Test performed | Result |
| --- | --- | --- |
| `mailto:brandzy26@gmail.com` | Exact `href` read from all four rendered surfaces; URL scheme checked as `mailto:`; email value matches config and unit tests. | Link markup and destination correct. A headless browser check cannot launch a local mail client, so actual message composition was not opened on this machine. |
| `tel:+919573749378` | Exact `href` read from all four rendered surfaces; scheme checked as `tel:`; number matches config. | Link markup and destination correct. Headless Edge cannot place a call, so the handset dialler was not opened. |
| `https://wa.me/919573749378` | Exact `href` and safe new-tab attributes read from all surfaces; live request sent with `curl` (no redirects followed). | **Works.** HTTP `302` to `https://api.whatsapp.com/send/?phone=919573749378&text&type=phone_number&app_absent=0`, with the correct phone number. |
| `https://www.instagram.com/brandzy_marketingagency/` | Exact `href` and safe new-tab attributes read from all surfaces; profile URL found on the official Wix site and live request sent with `curl` following redirects. | **Works.** HTTP `200` at the final URL `https://www.instagram.com/brandzy_marketingagency/`. |

### Source scan for stale or conflicting details

`tests/contact.test.mjs` scans `editorial/src`, `editorial/shared` and `editorial/server` for email-like strings, `wa.me` links, `tel:` links and `instagram.com` links:

- The only email-like values are `brandzy26@gmail.com` and the non-contact form placeholder `you@yourcompany.com`.
- The only WhatsApp target is `https://wa.me/919573749378`.
- The only `tel:` target is `tel:+919573749378`.
- The only Instagram destination is `https://www.instagram.com/brandzy_marketingagency/`. No invented handle appears.
- No `contact@brandzy.com`, `contact@brandzy.ai`, `brandzyoff` or `brandzycreatives` value appears in the editorial app.

**Legacy code outside the editorial app:** `src/components/TalosClosingFooter.tsx` (the separate old Talos surface) still contains `mailto:contact@brandzy.com` and `https://instagram.com`. It is not rendered by the editorial app and was not edited in this pass. Do not reuse its email or treat its generic Instagram link as a verified profile.

---

## 4. Instagram verification

The instruction was: preserve the existing Instagram destination and verify the actual profile URL; do not invent or substitute a profile.

The editorial repository had no profile URL. During production verification, the official Brandzy Wix site (`https://smartyadnan686.wixsite.com/brandzy`) was inspected. Its Social Bar links to:

`https://www.instagram.com/brandzy_marketingagency/`

That exact URL is now used in `shared/contact-config.mjs`. `profileVerified` is `true`. The profile URL returned HTTP `200` when checked. No handle was invented or substituted.

The production CSP allows only two additional exact origins: `https://static.cloudflareinsights.com` for script loading and `https://cloudflareinsights.com` for reporting. Freebuff Sites injects the Cloudflare Web Analytics beacon into HTML at its edge; blocking it caused a CSP console error on every production page. `frame-ancestors` remains `'self' https://smartyadnan686.wixsite.com`.

---

## 5. Enquiry form and email-provider disclosure

The existing form and server path are preserved:

- Required fields and email format validation still run in the browser; server validation remains the authority.
- Field errors, `aria-invalid`, form status and focus handling remain in place.
- Valid enquiries are stored in the JSON lead store; duplicates and rate limits are unchanged.
- The client now reads `GET /api/health` and shows the real email-provider state.
- With Brevo unconfigured (`email: "not_configured"`), both the form and the success state state: **“Email delivery is not configured yet.”** They explain that the enquiry is stored for manual review and offer the email and WhatsApp links.
- No copy claims an email was sent. `Brevo` credentials are absent in this environment, so live email delivery remains unconfirmed; leads are stored with `acknowledgementStatus: "skipped_not_configured"` and `notifyStatus: "skipped_not_configured"`.

---

## 6. Checks run

```text
npm run build (tsc --noEmit + vite build) ......... passed (test build and clean build)
npm test ........................................... 13/13 passed (18/18 after the 2026-12-28 taxonomy pass, re-audit and visual/typography overhaul)
node scripts/verify-ui.mjs ........................ 99/99 passed (130/130 after the 2026-12-28 taxonomy pass, re-audit, visual/typography overhaul, expanded hierarchy display and interaction/typography polish; contact checks unchanged and passing)
built CSS approved palette ........................ passed (14 colours)
live curl: WhatsApp destination ................... 302 to correct api.whatsapp.com/send phone number
live curl: Instagram destination .................. 200 at https://www.instagram.com/brandzy_marketingagency/
```

Browser checks ran against `http://127.0.0.1:4173` with the local test iframe parent origin `http://127.0.0.1:4180`, then screenshots were reviewed at 1440×900 and 390×844 for the footer, Contact page, The Next Edition, enquiry form and mobile drawer. The mobile drawer contact grid was corrected from an initial cramped four-column layout to 2×2 after visual review.

### Not verified

- Actual handoff to a local mail app or phone dialler (headless browser limitation).
- Live Brevo email delivery (no credentials configured).
- Live Wix embedding and deployed HTTPS hosting (unchanged from prior audits).

---

## 7. Files changed

- `editorial/shared/contact-config.mjs` (new) — central contact config and four-column order.
- `editorial/shared/contact-config.d.mts` (new) — typings.
- `editorial/src/components/ContactGrid.tsx` (new) — shared contact grid.
- `editorial/src/components/Footer.tsx` — footer contact band.
- `editorial/src/pages/ContactPage.tsx` — direct-contact band.
- `editorial/src/components/ClosingFeature.tsx` — The Next Edition contact band.
- `editorial/src/components/Masthead.tsx` — mobile drawer contact block.
- `editorial/src/components/EnquiryForm.tsx` — live email-delivery disclosure and direct links.
- `editorial/src/lib/contact.ts` — health-status client and honest submit error wording.
- `editorial/src/content/site.json` — direct-contact and delivery disclosure copy; outdated footer note replaced.
- `editorial/src/styles/global.css` — contact grid, footer band, closing/contact/mobile variants, delivery notice and responsive layout.
- `editorial/tests/contact.test.mjs` — config and source-conflict tests.
- `editorial/scripts/verify-ui.mjs` — contact link, CTA, drawer and disclosure checks.
- `docs/BRANDZY_CONTACT_AUDIT.md` (new) — this audit.
- `editorial/README.md`, `docs/BRANDZY_EDITORIAL_APP.md` — status, counts and limitations updated.
