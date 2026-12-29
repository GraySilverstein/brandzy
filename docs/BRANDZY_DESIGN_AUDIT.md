# Brandzy — Design & Brand Identity Audit

**Date:** 2026-12-24  
**Scope:** `editorial/` — Brandzy, *The Studio Journal*, Issue 01  
**Design direction:** an independent contemporary design and culture publication with a creative studio behind it, not a generic agency site.

---

## 1. Verdict

The app now reads as **one publication with different pages and section compositions**. The masthead, issue metadata, oversized Manrope headlines, outlined section numerals, hairline rules, captions, blue contour lines, editorial photography and blue back-cover contact feature repeat across every route. No section uses a rounded card grid as a default, and no page falls back to a generic agency template.

The quality gate is met for the local standalone app and the local cross-origin iframe harness. **Actual Wix embedding and a live HTTPS deployment remain outstanding.** See §9 and §10.

---

## 2. Official logo audit

Both supplied URLs were fetched and inspected.

| Asset | Result |
| --- | --- |
| `https://static.wixstatic.com/media/309992_12425b26c5674a2e9fa1505d504e960f~mv2.webp` | The URL returns a **1366×720 screenshot of a Wix page** (with browser chrome and site content), not a usable logo file. It was rejected for logo use. |
| `https://static.wixstatic.com/media/309992_9f03eb70458a482092638ea28a545678~mv2.png` | Original Brandzy logo on a black background, **1552×1013 RGB**, including the wordmark, mark and “Building Brands” line. Selected as the official logo asset. |

- The PNG was copied **byte-for-byte** to `editorial/public/brand/brandzy-logo-official.png`. SHA-256 for both source and bundled copy: `33ab1dd94dfb312c4ffbdac042ad24c26ea19a4f02b8f3fe4150f26410729632`.
- It is rendered on the approved `#050505` background with `mix-blend-mode: lighten`. This removes the black background without cropping, stretching, redrawing or recolouring the mark. Original proportions and colours are preserved.
- Used at natural aspect ratio in the masthead, the colophon logo and the fatal-error state, and as the default Open Graph image. `width="1552" height="1013"` is set on the element; the browser test confirms `naturalWidth=1552`, `naturalHeight=1013`.
- Previously derived `brandzy-logo-header.png`, `brandzy-logo-footer.png`, `brandzy-logo-primary-transparent.png` and `brandzy-logo-symbol.png` files were removed from the app. Existing favicon/PWA icon files remain provided assets (see §10).
- Action for owner: confirm whether the WebP URL was intended for a different file. The PNG is the only supplied URL that contains the actual logo.

---

## 3. Palette and tokens

All colours are declared once in `editorial/src/styles/tokens.css`. A scan of the production CSS found **14 hex colours**, all from the approved list, and no old palette values.

| Token | Hex | Role |
| --- | --- | --- |
| `--blue` | `#0062F5` | Dominant accent: CTAs, links, issue bar, rules, active states, The Next Edition, SEO/strategy and digital accents |
| `--cyan` | `#009BF9` | Secondary accent: focus rings, hover states, labels, content/social and restrained digital accents |
| `--green` | `#2AB625` | Analytics/growth numerals and available status dot |
| `--yellow` | `#FDC503` | Social/content accents, ready · key pending status dot |
| `--orange` | `#FD7303` | Branding and creative accent and feature artwork |
| `--red` | `#F92514` | Form validation errors only |
| `--bg` | `#050505` | Primary page, masthead and cover background |
| `--bg-raised` | `#0D0D0D` | Alternating editorial sections, cards, dropdown |
| `--bg-elevated` | `#171717` | Elevated panels and artwork surfaces |
| `--bg-elevated-2` | `#202020` | Reserved elevated surface token (grid/blueprint details) |
| `--text` | `#F5F5F5` | Headlines, body emphasis, primary text |
| `--text-muted` | `#A3A3A3` | Supporting copy, captions and metadata |
| `--text-dim` | `#737373` | Token kept for palette completeness; no longer used for body or secondary text after the 2026-12-28 typography pass (see `BRANDZY_TAXONOMY_UPGRADE_REPORT.md`) |
| `--line` | `#292929` | Borders, rules and dividers |

Service accents are assigned through `data-accent` in `src/content/index.ts`: strategy/SEO → blue; analytics/growth → green; branding/creative → orange; content/social → cyan and yellow; digital experiences → blue with restrained cyan. They appear only in small numerals, labels, rules and art markers — never as full-page surfaces.

Typography: Manrope only, self-hosted via `@fontsource-variable/manrope`; no second display face. Display headlines are heavy and tightly tracked; editorial labels are small, bold, uppercase and widely tracked; body and captions step down cleanly.

---

## 4. Section-by-section cohesion audit

| Section | Composition | Shared publication system |
| --- | --- | --- |
| **The Masthead** | Blue issue strip; official logo left; oversized “THE STUDIO JOURNAL” wordmark; `ISSUE 01` folio right; sticky nav with active blue rule; services directory dropdown; full-screen mobile index | Issue metadata, hairline rules, small uppercase nav labels, blue CTA |
| **The Cover Story** | Asymmetric 12-column hero: oversized “Your brand deserves to be seen.” with blue “seen.”; tall 3:4 photographic cover plate with outlined `01` and `SEEN.` overlay; facts and “In this issue” contents below; capability ticker | Contour lines, cover plate caption, folio metadata, same display scale and rules |
| **Editor’s Note** | Large outlined blue `01`, drop cap, wide reading column, signature and page reference | Numbered folio, blue accent, hairline footer, issue label |
| **The Index** | Twelve services as a two-column editorial index — not cards. Row numbers, accent-coloured numerals, status label, hover lane with accent rule | Index legend, outlined `02` section flag, same status label system |
| **Behind the Work** | Wide studio-desk photograph paired with five numbered stages in outlined numerals; black studio-rule pull box with blue left rule | Section flag `03`, caption line, numbered system, blue rules |
| **Featured Stories** | Four service features in three distinct compositions: lead landscape feature, tall portrait feature, and two horizontal media/text features; orange/cyan/blue-cyan artwork supports service identity | Section flag `04`; explicit note that these are service features, not client case studies; same labels, status labels and links |
| **The Journal** | Large lead note with photographic still-life, overlayed category and outlined `01`; right-hand numbered list of further notes | Section flag `05`, folio metadata, same link and caption language |
| **The Next Edition** | Full-bleed approved blue back cover with white display headline, contour lines, outlined `06`, white pill CTA and issue footer | The only full-blue surface; blue dominates the rest of the publication through accents |
| **The Colophon** | Large “End of Issue 01” statement, verified meta grid (Edition, Published by, Type, Correspondence), official logo, link columns, legal and issue line | Magazine footer, folio labels, blue link rules, same type hierarchy |
| **Interior pages** | Shared `PageIntro` with section folio, oversized title and side deck; then page-specific rhythm: editorial index for Services, photo-backed service file for Service Detail, narrative columns for About, empty archive plate for Our Work, numbered journal index, centred contact desk, draft legal spread, 404 index | Every route shares masthead, issue strip, nav, footer, kickers, headings, captions, rules and blue rules |

**Honesty check:** Featured Stories are labelled as service features and explicitly state that client work is published only with permission and verified outcomes. Our Work shows an “empty frames” archive plate and no invented case studies. The Journal contains the three original studio notes. The Colophon lists the studio enquiry desk as the correspondence route; no unverified email, phone or social handle was invented.

---

## 5. Art direction

Seven original editorial still-life images were produced for this issue and stored locally in `editorial/public/editorial/`:

- `cover.jpg` — blue/cyan glass loop on black (cover plate).
- `process.jpg` — dark studio desk with blue sketchbook, glass and colour chips (Behind the Work).
- `search.jpg` — blue contour lens in concrete light (SEO feature and service file).
- `brand.jpg` — orange/yellow folded forms on black (Branding feature and service file).
- `web.jpg` — glass grid panels in blue/cyan light (Web feature and service file).
- `content.jpg` — dark cards with cyan diagrams and yellow note (Content feature and service file).
- `journal.jpg` — notebooks, paper cards and blue lens (Journal lead and Journal index lead).

All are self-hosted, colour-directed to the approved palette and used with varied aspect ratios and intentional cropping. They contain no text, logos or people and do not depict client work. Service detail pages reuse the matching artwork as a photo-backed service file.

The Our Work page uses a typographic empty-archive plate rather than photography, so it cannot be mistaken for client work.

---

## 6. Screenshots — required widths

Screenshots are taken from the running production build with reduced motion enabled and the skip link hidden for capture only. Files are in `docs/audit/`.

### Cover story at 390, 768, 1024 and 1440

| 390px | 768px |
| --- | --- |
| ![Cover at 390px](audit/cover-390.jpg) | ![Cover at 768px](audit/cover-768.jpg) |

| 1024px | 1440px |
| --- | --- |
| ![Cover at 1024px](audit/cover-1024.jpg) | ![Cover at 1440px](audit/cover-1440.jpg) |

[Open 1920px cover screenshot](audit/cover-1920.jpg)

### Homepage sections at 1440px

![Editor’s Note](audit/editors-note-1440.jpg)

![The Index](audit/index-1440.jpg)

![Behind the Work](audit/behind-the-work-1440.jpg)

![Featured Stories](audit/features-1440.jpg)

![The Journal](audit/journal-1440.jpg)

![The Next Edition](audit/next-edition-1440.jpg)

![The Colophon](audit/colophon-1440.jpg)

### Mobile reading flow

| Featured Stories at 390px | Contact at 390px |
| --- | --- |
| ![Featured Stories at 390px](audit/features-390.jpg) | ![Contact page at 390px](audit/contact-390.jpg) |

### Interior pages and full-page context

| Services catalogue | Service detail |
| --- | --- |
| ![Services catalogue](audit/services-1440.jpg) | ![SEO service detail](audit/service-detail-1440.jpg) |

[Open full Our Work page screenshot](audit/our-work-1440.jpg)

---

## 7. Responsive and iframe results

| Requirement | Result |
| --- | --- |
| 390px | Pass — 12 routes render cleanly; mobile drawer works; no horizontal overflow; cover, index, process, features and contact stack deliberately |
| 768px | Pass — compact desktop masthead with menu toggle; single-column features; no overflow |
| 1024px | Pass — two-column cover, desktop nav, asymmetric features, two-column services; no overflow |
| 1440px | Pass — full editorial grid; container capped at 1440px; no overflow |
| 1920px | Pass — content centred within 1440px container; no stretched type or overflow |
| Page height | Expands naturally with content; no fixed page heights; no scroll hijacking. Home height is about 9,654px at 1440px in the iframe test. |
| Iframe width | Responsive CSS and container queries use the frame viewport. A 390px iframe resize passed with no horizontal overflow. |
| Iframe height | Local host receives `{ type: "brandzy:embed:height", version: 1, height }` only from the exact test parent origin. Iframe height matched content at 1440 and 390, so there is no nested scrollbar. |
| Direct routes and refresh | Deep service and journal URLs load and refresh both standalone and inside the iframe. |
| Fonts and images | Manrope loaded; all local images loaded; no broken images or console/network errors across all 12 routes at all five widths. |
| Framing policy | `frame-ancestors` present; no `X-Frame-Options`; framing allowed in local cross-origin harness under the configured exact parent origin. |

**Important:** the iframe test uses a local host page on `http://127.0.0.1:4180` with a build made for that test origin. It demonstrates iframe behaviour and height messaging, not Wix compatibility. The final committed build is rebuilt without the local test origin.

---

## 8. Functional verification results

Run on 2026-12-24 with Microsoft Edge via `playwright-core`.

| Check | Result |
| --- | --- |
| `npm run build` (`tsc --noEmit` + Vite production build) | Passed |
| `npm test` (Node test runner: validation, duplicate, concurrency, rate limit, Brevo mock/failure, config) | 8/8 at design baseline; **11/11 passed** after the canonical service-order pass |
| `node scripts/verify-ui.mjs` | **66/66 passed** at the design audit baseline; **80/80 passed** after the [motion enhancement pass](BRANDZY_MOTION_AUDIT.md); **89/89 passed** after the canonical service-order pass |
| Built CSS palette scan | 14 approved colours, 0 outside palette |
| Design-token check | 14 tokens match approved hex values |
| Official logo check | Correct file, alt, 1552×1013 natural dimensions in masthead and colophon |
| Internal links and hash targets | 23 unique destinations resolved; all hash targets exist |
| Contact flow | Empty-submit validation, invalid-field focus/aria, valid success, server storage, duplicate protection, query/service preselection, honeypot, iframe submission |
| Services and navigation | Services dropdown keyboard/Escape/arrow/navigation, About route, dynamic service refresh, filters (12 / 5 / 2 / 5) |
| Mobile | Drawer opens, traps focus, locks scroll, lists 12 services, Escape restores focus/scroll, link navigation closes drawer |
| Loading/error/fallback | Route loader, error boundary present; SPA deep-route and 404 asset handling verified server-side |
| Local iframe harness | CSP framing, height messages with exact origin, no nested scroll, in-frame navigation, route-change height update, direct refresh, contact submit |
| `node scripts/scan-secrets.mjs` (repo root) | Passed — no committed key material matched |

No known unresolved visual or functional defect was found at the tested widths. Known limits and outstanding items follow.

---

## 9. Known limitations

- **Actual Wix embedding was not tested.** The connected Wix app exposes account-level tools only; it has no page/editor or publish tools, and no native Brandzy Wix site exists. The local cross-origin iframe harness is evidence of iframe behaviour only. Do not claim Wix compatibility until the live embedded page is tested.
- **No live HTTPS deployment exists.** No hosting credentials or target host were provided. The final build is ready to deploy; see `editorial/README.md` §4.
- **Contact email is not configured.** Leads are stored in the JSON store; email status is `skipped_not_configured`. Live Brevo delivery was not tested (mock transport tests pass).
- **Legal pages are drafts.** Privacy and Terms are marked `noindex`; entity details, governing law and legal review are required.
- **No client portfolio or testimonials.** Our Work is an honest empty state and Featured Stories are clearly labelled service features. None of the copy invents clients, results or statistics.
- **Correspondence detail.** The Colophon lists only the studio enquiry form as a verified contact route. Email, phone and social links should be added only after the owner verifies them.
- **Favicons and PWA icons.** Existing icon files (`favicon.ico`, PNG favicons, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) remain in `public/brand/`. They are not used as the masthead or colophon logo. Replace them with owner-approved exports if needed.
- **Editorial images are original generated art.** The seven still-life images were produced for this issue and do not depict real clients or staff. If Brandzy wants actual studio photography, replace the files in `public/editorial/` while keeping the aspect-safe crops.
- **Browser coverage.** Automated browser tests use Microsoft Edge on Windows. Safari, Firefox and the actual Wix editor frame were not tested.

---

## 10. Outstanding actions before launch

1. Deploy the clean build to HTTPS with `VITE_SITE_URL`, persistent `LEAD_STORE_PATH` and optional Brevo credentials.
2. Set the exact Wix/custom-domain origin in `VITE_WIX_PARENT_ORIGINS` and `FRAME_ANCESTORS`; rebuild. Keep `X-Frame-Options` absent.
3. Embed the HTTPS URL in the intended Wix Harmony site. Apply the height-message listener if the host supports it; confirm auto-height or report the Harmony limitation.
4. Run the live Wix check at 390, 768, 1024, 1440 and 1920: no nested scrollbar, navigation, refresh, fonts/images, contact and console/network. Record the published URL and results.
5. Complete legal review and add verified contact details. Replace favicons or editorial imagery if the owner supplies approved files.
6. Confirm the supplied WebP URL. It currently resolves to a Wix page screenshot, not a logo; the supplied PNG is the official asset in use.
